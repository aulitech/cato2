/*
 * SPDX-License-Identifier: MIT
 *
 * The board's PDM microphone, streamed to MyCato over its Control channel
 * (control.c): the Mic tab records it.
 *
 * The audio is 16 kHz mono, in 20 ms frames, compressed 4:1 with IMA ADPCM
 * to 8 kB/s, so that it leaves the link room for the mouse and the console.
 * Each frame is one audio message on the Control channel:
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
 * The microphone is on only while MyCato has asked for it on the Control
 * channel (mic_set_wanted()); when it stops asking, or goes, the microphone
 * and its power are switched off.
 *
 * "mic" shows the state; "mic gain <dB>" sets the microphone's gain, -20 to
 * +20 dB in 0.5 dB steps, which is kept across restarts.
 */

#include <limits.h>
#include <stdlib.h>

#include <zephyr/audio/dmic.h>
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

static const struct device *const dmic = DEVICE_DT_GET(DT_NODELABEL(pdm0));
static const struct device *const mic_power = DEVICE_DT_GET(DT_PATH(msm261d3526hicpm_c_en));

K_MEM_SLAB_DEFINE_STATIC(blocks, BLOCK_BYTES, BLOCK_COUNT, 4);

/* MyCato wants the audio. */
static atomic_t wanted;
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

/* -------------------------------------------------------------- wanted --- */

/* MyCato asks for the audio over the Control channel (control.c), and stops. */
void mic_set_wanted(bool on)
{
	atomic_set(&wanted, on);
	k_sem_give(&wake);
}

/* On for its power alone (drain.c): control_audio() takes a frame only if MyCato has asked. */
static atomic_t kept_on;

#if IS_ENABLED(CONFIG_APP_BATTERY_TEST)
void mic_keep_on(bool on)
{
	atomic_set(&kept_on, on);
	k_sem_give(&wake);
}
#endif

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
		if (!atomic_get(&wanted) && !atomic_get(&kept_on)) {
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
		/* Never waiting on the link: a frame with no room is dropped. */
		if (control_audio(frame, FRAME_LEN)) {
			atomic_inc(&frames_sent);
		} else {
			atomic_inc(&frames_dropped);
		}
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
	bool on = atomic_get(&wanted) != 0;

	print_gain(sh, atomic_get(&gain_half_db));
	shell_print(sh, "state   %s, %u listening", on ? "on" : "off", on ? 1u : 0u);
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

	control_changed(CHANGED_MIC);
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
