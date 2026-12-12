/*
 * SPDX-License-Identifier: MIT
 *
 * What MyCato's Start tab keeps on the Cato, in its settings ("start/..."):
 * the name of the person who wears it, the name of whoever helped set it up,
 * and which of the tab's steps have been done. The Cato does nothing with
 * them itself; any MyCato that connects reads them ("start"), and a factory
 * reset forgets them with the other settings.
 */

#include <errno.h>
#include <string.h>
#include <zephyr/kernel.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/util.h>

#include "app.h"

#define START_NAME_MAX 63 /* bytes, UTF-8 */

/* The Start tab's steps, in its order: bit i of done is STEPS[i]. */
static const char *const STEPS[] = { "names", "quiet", "fit", "screen", "pointer" };

static K_MUTEX_DEFINE(lock);
static char user[START_NAME_MAX + 1];
static char helper[START_NAME_MAX + 1];
static uint32_t done;

/* Called when main() loads settings, for each stored "start/..." value. */
static int start_settings_set(const char *name, size_t len, settings_read_cb read_cb,
			      void *cb_arg)
{
	char buf[START_NAME_MAX + 1] = { 0 };
	char *to;
	ssize_t rc;

	if (settings_name_steq(name, "done", NULL)) {
		uint32_t value;

		if (len != sizeof(value)) {
			return -EINVAL;
		}
		rc = read_cb(cb_arg, &value, sizeof(value));
		if (rc < 0) {
			return rc;
		}
		k_mutex_lock(&lock, K_FOREVER);
		done = value & BIT_MASK(ARRAY_SIZE(STEPS));
		k_mutex_unlock(&lock);
		return 0;
	}
	if (settings_name_steq(name, "user", NULL)) {
		to = user;
	} else if (settings_name_steq(name, "helper", NULL)) {
		to = helper;
	} else {
		return -ENOENT;
	}
	if (len > START_NAME_MAX) {
		return -EINVAL;
	}
	rc = read_cb(cb_arg, buf, len);
	if (rc < 0) {
		return rc;
	}
	k_mutex_lock(&lock, K_FOREVER);
	memcpy(to, buf, sizeof(buf));
	k_mutex_unlock(&lock);
	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(start, "start", NULL, start_settings_set, NULL, NULL);

static int cmd_start(const struct shell *sh, size_t argc, char **argv)
{
	char u[sizeof(user)];
	char h[sizeof(helper)];
	char steps[64] = "";
	uint32_t d;

	k_mutex_lock(&lock, K_FOREVER);
	memcpy(u, user, sizeof(u));
	memcpy(h, helper, sizeof(h));
	d = done;
	k_mutex_unlock(&lock);

	for (size_t i = 0; i < ARRAY_SIZE(STEPS); i++) {
		if (d & BIT(i)) {
			strcat(steps, " ");
			strcat(steps, STEPS[i]);
		}
	}
	shell_print(sh, "user \"%s\"", u);
	shell_print(sh, "helper \"%s\"", h);
	shell_print(sh, "done:%s", d ? steps : " none");
	return 0;
}

static int hex_digit(char c)
{
	return c >= '0' && c <= '9' ? c - '0'
	     : c >= 'a' && c <= 'f' ? c - 'a' + 10
	     : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
}

/*
 * The name as typed, into name: the shell takes printable ASCII only, so
 * anything else (UTF-8 above all) comes as %XX, a byte each, and "%" as %25.
 * False if it is too long, an escape is broken, or it has what would break
 * the quotes it is shown in, or control characters.
 */
static bool name_decode(const char *in, char name[START_NAME_MAX + 1])
{
	size_t n = 0;

	while (*in) {
		int byte = (unsigned char)*in++;

		if (byte == '%') {
			int high = hex_digit(in[0]);
			int low = high < 0 ? -1 : hex_digit(in[1]);

			if (low < 0) {
				return false;
			}
			byte = high << 4 | low;
			in += 2;
		}
		if (byte < 0x20 || byte == 0x7f || byte == '"' || byte == '\\' ||
		    n == START_NAME_MAX) {
			return false;
		}
		name[n++] = (char)byte;
	}
	name[n] = '\0';
	return true;
}

static int set_name(const struct shell *sh, char *to, const char *key, size_t argc, char **argv)
{
	char name[START_NAME_MAX + 1];
	int err;

	if (!name_decode(argc > 1 ? argv[1] : "", name)) {
		shell_error(sh, "A name is at most %d bytes (characters beyond ASCII as %%XX), without "
				"quotes, backslashes or control characters", START_NAME_MAX);
		return -EINVAL;
	}
	k_mutex_lock(&lock, K_FOREVER);
	strcpy(to, name);
	/* Saved under the lock: two at once end with the store as the name is. */
	err = *name ? settings_save_one(key, name, strlen(name)) : settings_delete(key);
	k_mutex_unlock(&lock);
	control_changed(CHANGED_START);
	if (err) {
		shell_error(sh, "Applied, but not saved (err %d)", err);
	}
	return err;
}

static int cmd_start_user(const struct shell *sh, size_t argc, char **argv)
{
	return set_name(sh, user, "start/user", argc, argv);
}

static int cmd_start_helper(const struct shell *sh, size_t argc, char **argv)
{
	return set_name(sh, helper, "start/helper", argc, argv);
}

static int save_done(const struct shell *sh, uint32_t set, uint32_t clear)
{
	int err;

	k_mutex_lock(&lock, K_FOREVER);
	done = (done | set) & ~clear;
	err = done ? settings_save_one("start/done", &done, sizeof(done))
		   : settings_delete("start/done");
	k_mutex_unlock(&lock);
	control_changed(CHANGED_START);
	if (err) {
		shell_error(sh, "Applied, but not saved (err %d)", err);
	}
	return err;
}

static int cmd_start_done(const struct shell *sh, size_t argc, char **argv)
{
	bool off = argc > 2 && strcmp(argv[2], "off") == 0;

	if (argc > 2 && !off) {
		shell_error(sh, "Only \"off\" may follow the step");
		return -EINVAL;
	}
	for (size_t i = 0; i < ARRAY_SIZE(STEPS); i++) {
		if (strcmp(argv[1], STEPS[i]) == 0) {
			return save_done(sh, off ? 0 : BIT(i), off ? BIT(i) : 0);
		}
	}
	shell_error(sh, "No such step: names, quiet, fit, screen or pointer");
	return -EINVAL;
}

static int cmd_start_reset(const struct shell *sh, size_t argc, char **argv)
{
	int err;

	k_mutex_lock(&lock, K_FOREVER);
	user[0] = '\0';
	helper[0] = '\0';
	done = 0;
	err = settings_delete("start/user");
	err = settings_delete("start/helper") ?: err;
	err = settings_delete("start/done") ?: err;
	k_mutex_unlock(&lock);
	control_changed(CHANGED_START);
	if (err) {
		shell_error(sh, "Cleared, but not all of it from the store (err %d)", err);
	}
	return err;
}

SHELL_STATIC_SUBCMD_SET_CREATE(start_cmds,
	SHELL_CMD_ARG(user, NULL, "[name]  The name of the person who wears the Cato, other than "
		      "ASCII as %XX; none clears it", cmd_start_user, 1, 1),
	SHELL_CMD_ARG(helper, NULL, "[name]  The name of whoever helped set it up, likewise",
		      cmd_start_helper, 1, 1),
	SHELL_CMD_ARG(done, NULL, "<names|quiet|fit|screen|pointer> [off]  Mark a step of MyCato's Start "
		      "tab done, or not", cmd_start_done, 2, 1),
	SHELL_CMD(reset, NULL, "Forget the names and the steps done", cmd_start_reset),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(start, &start_cmds,
		   "MyCato's Start tab: who wears the Cato, who helped, and the steps done",
		   cmd_start);
