/*
 * SPDX-License-Identifier: MIT
 *
 * The board's PDM microphone, streamed over Bluetooth: the web app's Mic tab
 * records it.
 *
 * The audio is 16 kHz mono, in 20 ms frames, compressed 4:1 with IMA ADPCM
 * to 8 kB/s, so that it leaves the link room for the mouse and the console.
 * Each frame is one notification on the audio service's one characteristic:
 *
 *   0  sequence number, uint16 LE, one more for every frame recorded (so a
 *      frame that could not be sent shows as a gap of FRAME_MS)
 *   2  ADPCM predictor at the frame's start, int16 LE
 *   4  ADPCM step index at the frame's start, 0-88
 *   5  flags: bit 0 set on the first frame after the microphone started
 *   6  FRAME_SAMPLES 4-bit codes, two to a byte, the earlier one in the low half
 *
 * Every frame carries the decoder's state, so each decodes on its own.
 *
 * The microphone is on only while a connected device has asked for it, by
 * subscribing to the characteristic on this connection. A subscription a
 * bonded device left behind is restored when it reconnects, as Bluetooth has
 * it, but does not turn the microphone on: only a subscription written on
 * the connection does (on_subscribe()). Unsubscribing or disconnecting ends
 * it for that device, and with no device left the microphone and its power
 * are switched off.
 *
 * "mic" shows the state; "mic gain <dB>" sets the microphone's gain, -20 to
 * +20 dB in 0.5 dB steps, which is kept across restarts.
 */

#include <limits.h>
#include <stdlib.h>

#include <zephyr/audio/dmic.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/drivers/regulator.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/atomic.h>
#include <zephyr/sys/byteorder.h>
#include <zephyr/sys/util.h>

#include <hal/nrf_pdm.h>

#include "app.h"

LOG_MODULE_REGISTER(mic, LOG_LEVEL_INF);

#define SAMPLE_RATE   16000
#define FRAME_MS      20
#define FRAME_SAMPLES (SAMPLE_RATE * FRAME_MS / 1000)
#define BLOCK_BYTES   (FRAME_SAMPLES * sizeof(int16_t))
#define HEADER_LEN    6
#define FRAME_LEN     (HEADER_LEN + FRAME_SAMPLES / 2)

#define FLAG_START BIT(0)

/*
 * Blocks of samples for the PDM driver: two with the hardware, the rest
 * waiting to be read. The driver stops itself if it finds none free; the
 * thread then starts it again (see mic_thread()).
 */
#define BLOCK_COUNT 6
/* Frames waiting to be sent: 160 ms. A frame with no room is dropped. */
#define QUEUE_FRAMES 8
/* Frames sent and not yet reported gone, all links together. */
#define SEND_WINDOW  3
#define SEND_WAIT_MS 1000
#define RETRY_MS     5
/* Frames thrown away after the microphone starts, while it settles. */
#define SETTLE_FRAMES 5
/* A read that waits longer than this means the driver has stopped. */
#define READ_TIMEOUT_MS (4 * FRAME_MS)

/* The PDM gain register: 0.5 dB steps, 0x28 being 0 dB. */
#define GAIN_MIN_HALF_DB (-40)
#define GAIN_MAX_HALF_DB 40

BUILD_ASSERT(FRAME_SAMPLES % 2 == 0);
BUILD_ASSERT(NRF_PDM_GAIN_DEFAULT + GAIN_MIN_HALF_DB == NRF_PDM_GAIN_MINIMUM &&
	     NRF_PDM_GAIN_DEFAULT + GAIN_MAX_HALF_DB == NRF_PDM_GAIN_MAXIMUM);
BUILD_ASSERT(SEND_WINDOW < CONFIG_BT_ATT_TX_COUNT);
BUILD_ASSERT(CONFIG_BT_MAX_CONN <= 32);

static const struct device *const dmic = DEVICE_DT_GET(DT_NODELABEL(pdm0));
static const struct device *const mic_power = DEVICE_DT_GET(DT_PATH(msm261d3526hicpm_c_en));

K_MEM_SLAB_DEFINE_STATIC(blocks, BLOCK_BYTES, BLOCK_COUNT, 4);
K_MSGQ_DEFINE(frames, FRAME_LEN, QUEUE_FRAMES, 1);

/* Connections, by bt_conn_index(), that asked for the audio on this link. */
static atomic_t listeners;
/* Gain wanted, in half dB. Set by the shell, applied by the thread. */
static atomic_t gain_half_db;
/* Set once, ahead of power-off: the thread stops for good. */
static atomic_t shut;
static atomic_t frames_sent;
static atomic_t frames_dropped;

/* The thread waits on this while there is nothing to do. */
static K_SEM_DEFINE(wake, 0, 1);
static K_SEM_DEFINE(shut_done, 0, 1);

/* ---------------------------------------------------------------- ADPCM --- */

static const int16_t step_table[89] = {
	7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45,
	50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230,
	253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
	1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327,
	3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487,
	12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
};

static const int8_t index_table[16] = {
	-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8,
};

struct adpcm {
	int32_t predictor;
	int32_t index;
};

static uint8_t adpcm_encode(struct adpcm *s, int32_t sample)
{
	int32_t step = step_table[s->index];
	int32_t diff = sample - s->predictor;
	int32_t delta = step >> 3;
	uint8_t code = 0;

	if (diff < 0) {
		code = 8;
		diff = -diff;
	}
	if (diff >= step) {
		code |= 4;
		diff -= step;
		delta += step;
	}
	step >>= 1;
	if (diff >= step) {
		code |= 2;
		diff -= step;
		delta += step;
	}
	step >>= 1;
	if (diff >= step) {
		code |= 1;
		delta += step;
	}

	s->predictor = CLAMP(s->predictor + ((code & 8) ? -delta : delta), INT16_MIN, INT16_MAX);
	s->index = CLAMP(s->index + index_table[code], 0, ARRAY_SIZE(step_table) - 1);
	return code;
}

/* -------------------------------------------------------------- sending --- */

/*
 * Frames are sent from the system work queue, where a notification that finds
 * no buffer free fails at once instead of waiting: the microphone's thread
 * must never wait on the link. Then the frame is tried again shortly. A
 * frame goes to every listener, and only once to each.
 */
static K_SEM_DEFINE(window, SEND_WINDOW, SEND_WINDOW);
static int64_t window_used_ms; /* when the window last had room; system work queue only */

static void send_frames(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(send_work, send_frames);

/* The frame being sent, and to whom it has gone. System work queue only. */
static uint8_t head[FRAME_LEN];
static bool have_head;
static uint32_t head_done;
static bool head_blocked;

static void frame_gone(struct bt_conn *conn, void *user_data)
{
	k_sem_give(&window);
}

static const struct bt_gatt_attr *audio_attr(void);

static void send_head_to(struct bt_conn *conn, void *data)
{
	uint32_t bit = BIT(bt_conn_index(conn));
	struct bt_gatt_notify_params params = {
		.attr = audio_attr(),
		.data = head,
		.len = FRAME_LEN,
		.func = frame_gone,
	};
	int err;

	if (head_blocked || !(atomic_get(&listeners) & bit) || (head_done & bit)) {
		return;
	}
	/* Too small a packet for a frame (it fails as if out of buffers): skipped. */
	if (bt_gatt_get_mtu(conn) < FRAME_LEN + 3) {
		head_done |= bit;
		return;
	}
	if (k_sem_take(&window, K_NO_WAIT) != 0) {
		/*
		 * Nothing reported gone for a long time: those notifications
		 * went with a link that dropped. Start again with the window
		 * open. One reported late finds it full and is not counted.
		 */
		if (k_uptime_get() - window_used_ms < SEND_WAIT_MS) {
			head_blocked = true;
			return;
		}
		for (int i = 0; i < SEND_WINDOW; i++) {
			k_sem_give(&window);
		}
		(void)k_sem_take(&window, K_NO_WAIT);
	}
	window_used_ms = k_uptime_get();

	err = bt_gatt_notify_cb(conn, &params);
	if (err == 0) {
		head_done |= bit;
		return;
	}
	/* Not queued, so not reported gone either. */
	k_sem_give(&window);
	if (err == -ENOMEM || err == -ENOBUFS || err == -EAGAIN) {
		head_blocked = true;
	} else {
		/* Unsubscribed or disconnecting: not this one, then. */
		head_done |= bit;
	}
}

static void send_frames(struct k_work *work)
{
	for (;;) {
		if (!have_head) {
			if (k_msgq_get(&frames, head, K_NO_WAIT) != 0) {
				return;
			}
			have_head = true;
			head_done = 0;
		}
		head_blocked = false;
		bt_conn_foreach(BT_CONN_TYPE_LE, send_head_to, NULL);
		if (head_blocked) {
			k_work_reschedule(&send_work, K_MSEC(RETRY_MS));
			return;
		}
		have_head = false;
		if (head_done != 0) {
			atomic_inc(&frames_sent);
		}
	}
}

/* --------------------------------------------------------------- service --- */

#define UUID_AUDIO_SERVICE BT_UUID_DECLARE_128( \
	BT_UUID_128_ENCODE(0x7c3b0010, 0x5f1e, 0x4c8a, 0x9d2e, 0x3a6b8f1c2d4e))
#define UUID_AUDIO_STREAM BT_UUID_DECLARE_128( \
	BT_UUID_128_ENCODE(0x7c3b0011, 0x5f1e, 0x4c8a, 0x9d2e, 0x3a6b8f1c2d4e))

/* Only a write on this connection, never a subscription restored from a bond. */
static ssize_t on_subscribe(struct bt_conn *conn, const struct bt_gatt_attr *attr,
			    uint16_t value)
{
	uint32_t bit = BIT(bt_conn_index(conn));

	if (value & BT_GATT_CCC_NOTIFY) {
		atomic_or(&listeners, bit);
	} else {
		atomic_and(&listeners, ~bit);
	}
	k_sem_give(&wake);
	return sizeof(value);
}

BT_GATT_SERVICE_DEFINE(audio_service,
	BT_GATT_PRIMARY_SERVICE(UUID_AUDIO_SERVICE),
	BT_GATT_CHARACTERISTIC(UUID_AUDIO_STREAM, BT_GATT_CHRC_NOTIFY, BT_GATT_PERM_NONE,
			       NULL, NULL, NULL),
	BT_GATT_CCC_WITH_WRITE_CB(NULL, on_subscribe,
				  BT_GATT_PERM_READ | BT_GATT_PERM_WRITE_ENCRYPT),
);

static const struct bt_gatt_attr *audio_attr(void)
{
	return &audio_service.attrs[1];
}

static void on_disconnected(struct bt_conn *conn, uint8_t reason)
{
	atomic_and(&listeners, ~BIT(bt_conn_index(conn)));
	k_sem_give(&wake);
}

BT_CONN_CB_DEFINE(mic_conn_callbacks) = {
	.disconnected = on_disconnected,
};

/* ---------------------------------------------------------------- thread --- */

/*
 * The thread alone drives the PDM driver and the microphone's power, so that
 * starting, stopping and changing the gain never overlap.
 */
static bool running;
static int applied_gain = INT_MIN;

static void apply_gain(void)
{
	int half_db = atomic_get(&gain_half_db);

	if (running && half_db != applied_gain) {
		nrf_pdm_gain_set(NRF_PDM, NRF_PDM_GAIN_DEFAULT + half_db,
				 NRF_PDM_GAIN_DEFAULT + half_db);
		applied_gain = half_db;
	}
}

/* Hands every block still waiting back to the pool. */
static void drain(int32_t timeout_ms)
{
	void *block;
	size_t size;

	while (dmic_read(dmic, 0, &block, &size, timeout_ms) == 0) {
		k_mem_slab_free(&blocks, block);
	}
}

static void mic_stop(void)
{
	if (!running) {
		return;
	}
	(void)dmic_trigger(dmic, DMIC_TRIGGER_STOP);
	/* What was recorded before the stop, and anything the stop releases. */
	drain(FRAME_MS);
	(void)regulator_disable(mic_power);
	running = false;
	LOG_INF("Microphone off");
}

static int mic_start(void)
{
	struct pcm_stream_cfg stream = {
		.pcm_rate = SAMPLE_RATE,
		.pcm_width = 16,
		.block_size = BLOCK_BYTES,
		.mem_slab = &blocks,
	};
	struct dmic_cfg cfg = {
		.io = {
			/* 1.024 MHz, 64 times the sample rate. */
			.min_pdm_clk_freq = 1000000,
			.max_pdm_clk_freq = 1100000,
			.min_pdm_clk_dc = 40,
			.max_pdm_clk_dc = 60,
		},
		.streams = &stream,
		.channel = {
			.req_num_streams = 1,
			.req_num_chan = 1,
			.req_chan_map_lo = dmic_build_channel_map(0, 0, PDM_CHAN_LEFT),
		},
	};
	int err;

	err = regulator_enable(mic_power);
	if (err) {
		return err;
	}
	err = dmic_configure(dmic, &cfg);
	if (err) {
		(void)regulator_disable(mic_power);
		return err;
	}
	running = true;
	applied_gain = INT_MIN;
	apply_gain();
	err = dmic_trigger(dmic, DMIC_TRIGGER_START);
	if (err) {
		mic_stop();
		return err;
	}
	LOG_INF("Microphone on");
	return 0;
}

static void mic_thread(void *p1, void *p2, void *p3)
{
	/* A first-order high-pass at about 10 Hz takes off the microphone's offset. */
	int32_t hp_in = 0;
	int32_t hp_out_q8 = 0;
	struct adpcm state = { 0 };
	uint8_t frame[FRAME_LEN];
	uint16_t seq = 0;
	int settle = 0;
	bool first = false;

	if (!device_is_ready(dmic) || !device_is_ready(mic_power)) {
		LOG_ERR("Microphone not ready");
		return;
	}

	for (;;) {
		void *block;
		size_t size;
		int err;

		if (atomic_get(&shut)) {
			mic_stop();
			k_sem_give(&shut_done);
			return;
		}
		if (atomic_get(&listeners) == 0) {
			mic_stop();
			(void)k_sem_take(&wake, K_FOREVER);
			continue;
		}
		if (!running) {
			err = mic_start();
			if (err) {
				LOG_ERR("Could not start the microphone (err %d)", err);
				(void)k_sem_take(&wake, K_MSEC(1000));
				continue;
			}
			hp_in = 0;
			hp_out_q8 = 0;
			state = (struct adpcm){ 0 };
			settle = SETTLE_FRAMES;
			first = true;
		}
		apply_gain();

		err = dmic_read(dmic, 0, &block, &size, READ_TIMEOUT_MS);
		if (err) {
			/* The driver stopped (it ran out of blocks): start again. */
			LOG_WRN("Microphone stalled (err %d), restarting", err);
			mic_stop();
			continue;
		}

		const int16_t *pcm = block;

		sys_put_le16(seq, &frame[0]);
		sys_put_le16((uint16_t)(int16_t)state.predictor, &frame[2]);
		frame[4] = state.index;
		frame[5] = first ? FLAG_START : 0;

		for (size_t i = 0; i < FRAME_SAMPLES; i += 2) {
			uint8_t codes = 0;

			for (size_t j = 0; j < 2; j++) {
				int32_t x = pcm[i + j];

				hp_out_q8 += ((x - hp_in) << 8) - (hp_out_q8 >> 8);
				hp_in = x;
				codes |= adpcm_encode(&state,
						      CLAMP(hp_out_q8 >> 8, INT16_MIN, INT16_MAX))
					 << (4 * j);
			}
			frame[HEADER_LEN + i / 2] = codes;
		}
		k_mem_slab_free(&blocks, block);

		if (settle > 0) {
			/* Encoded all the same, so that the filter and the encoder settle too. */
			settle--;
			continue;
		}
		first = false;
		seq++;
		if (k_msgq_put(&frames, frame, K_NO_WAIT) != 0) {
			atomic_inc(&frames_dropped);
		}
		k_work_schedule(&send_work, K_NO_WAIT);
	}
}

K_THREAD_DEFINE(mic_tid, 1536, mic_thread, NULL, NULL, NULL, K_PRIO_PREEMPT(5), 0, 0);

void mic_off(void)
{
	atomic_set(&shut, 1);
	k_sem_give(&wake);
	(void)k_sem_take(&shut_done, K_MSEC(500));
}

/* --------------------------------------------------------------- settings --- */

static int mic_settings_set(const char *name, size_t len, settings_read_cb read_cb,
			    void *cb_arg)
{
	int8_t value;
	ssize_t rc;

	if (!settings_name_steq(name, "gain", NULL)) {
		return -ENOENT;
	}
	if (len != sizeof(value)) {
		return -EINVAL;
	}
	rc = read_cb(cb_arg, &value, sizeof(value));
	if (rc < 0) {
		return rc;
	}
	if (value >= GAIN_MIN_HALF_DB && value <= GAIN_MAX_HALF_DB) {
		atomic_set(&gain_half_db, value);
	}
	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(mic, "mic", NULL, mic_settings_set, NULL, NULL);

/* ------------------------------------------------------------------ shell --- */

static void print_gain(const struct shell *sh, int half_db)
{
	shell_print(sh, "gain    %c%d.%d dB", half_db < 0 ? '-' : '+', abs(half_db) / 2,
		    abs(half_db) % 2 ? 5 : 0);
}

static int cmd_mic(const struct shell *sh, size_t argc, char **argv)
{
	uint32_t who = atomic_get(&listeners);

	print_gain(sh, atomic_get(&gain_half_db));
	shell_print(sh, "state   %s, %u listening", who ? "on" : "off", (unsigned int)__builtin_popcount(who));
	shell_print(sh, "frames  %u sent, %u dropped", (unsigned int)atomic_get(&frames_sent),
		    (unsigned int)atomic_get(&frames_dropped));
	shell_print(sh, "format  %d Hz mono, IMA ADPCM, %d ms frames", SAMPLE_RATE, FRAME_MS);
	return 0;
}

static int cmd_mic_gain(const struct shell *sh, size_t argc, char **argv)
{
	char *end;
	double twice = 2.0 * strtod(argv[1], &end);
	int8_t half_db;
	int err;

	if (end == argv[1] || *end != '\0' || !(twice >= GAIN_MIN_HALF_DB) ||
	    !(twice <= GAIN_MAX_HALF_DB) || twice != (double)(int8_t)twice) {
		shell_error(sh, "Gain must be %d to %d dB, in steps of 0.5", GAIN_MIN_HALF_DB / 2,
			    GAIN_MAX_HALF_DB / 2);
		return -EINVAL;
	}
	half_db = (int8_t)twice;

	atomic_set(&gain_half_db, half_db);
	/* Applied by the thread with the next frame, if the microphone is on. */
	k_sem_give(&wake);

	err = settings_save_one("mic/gain", &half_db, sizeof(half_db));
	if (err) {
		shell_error(sh, "Applied, but not saved (err %d)", err);
		return err;
	}
	print_gain(sh, half_db);
	return 0;
}

SHELL_STATIC_SUBCMD_SET_CREATE(mic_cmds,
	SHELL_CMD_ARG(gain, NULL, "<dB>  Microphone gain, -20 to +20 in steps of 0.5",
		      cmd_mic_gain, 2, 0),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(mic, &mic_cmds, "Show the microphone's state, or change its gain", cmd_mic);
