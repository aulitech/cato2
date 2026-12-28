// SPDX-License-Identifier: MIT
//
// MyCato's privacy box (decision 131). MyCato reads how someone moves, which
// can say something about their health. So a sheet slides up over its first
// screen, says what it uses, and asks them to agree. Until the box there is
// ticked, the app is off: app.js, which starts all the rest, is not run.
// Nothing looks for a Cato, nothing is asked of the server, and nothing is
// kept in the browser. The privacy policy and the user guide can be read
// meanwhile. Once MyCato runs, the sheet slides shut and is gone.
//
// What is kept of the answer, in this browser alone, is which policy it was
// for, and when. Raise POLICY when privacy.html changes in a way that people
// must agree to anew (other data, another use of it, someone else who gets
// it or is responsible for it), not for its wording: everyone is then asked
// again.
//
// Unticking the box in Settings takes the agreement back: the page loads
// again, which lets go of the Catos, and asks. Nothing else is deleted.
// MyCato's other windows in this browser follow, both ways.
//
// Not named after consent: ad blockers block files that are, for the cookie
// banners they mostly belong to, and MyCato would never start.
//
// A plain script in the page's head, so that the page is drawn once, as it
// stays. The class "asking", with which only the first screen shows, is on the
// page from the start (index.html): this takes it off if someone has agreed
// before, and else app.js does as it starts.

(() => {
	const KEY = "cato-consent"; // { policy, at }
	const POLICY = 2; // 2: it names who is responsible, and on what grounds (decision 146)
	const CATOS_KEY = "cato-catos"; // catos.js: the Catos this browser knows
	const LAYOUT_KEY = "cato-layout"; // layout.js: whether the console shows, among it
	const SLOW_MS = 1500; // said, if the app takes longer than this to start
	const DEAD_MS = 10000; // and if it has not started this long after it was loaded
	const LOOK_MS = 1000; // whether an upgrade is done, looked at this often
	const LET_GO_MS = 3000; // for the Catos to be let go of; the page goes then anyway
	const SHUT_MS = 2000; // the sheet is gone by then, however long its styles take
	// Said by the page itself, too, should this file be missing (index.html).
	const LOST = "MyCato could not be loaded. Check the internet connection, and anything that blocks parts of a page, "
		+ "such as an ad blocker. Then try again.";

	const root = document.documentElement;
	const $ = (id) => document.getElementById(id);
	const asking = () => root.classList.contains("asking");
	let started = false; // app.js is loaded, or being loaded
	let app = null; // what app.js says of itself, once it runs: running()
	let given = null; // the answer, in a browser that keeps nothing for this page

	/** The answer kept, { policy, at }, or null. */
	function read() {
		try {
			const kept = JSON.parse(localStorage.getItem(KEY));

			return typeof kept?.policy === "number" ? kept : given;
		} catch {
			return given;
		}
	}

	const agreed = () => read()?.policy === POLICY;

	if (agreed()) {
		root.classList.remove("asking");
	}

	// ----------------------------------------------------------- the app ---

	function start() {
		if (started) {
			return;
		}
		started = true;
		const script = document.createElement("script");

		script.type = "module";
		script.src = "app.js";
		script.addEventListener("error", () =>
			trouble(LOST));
		script.addEventListener("load", () => setTimeout(() => {
			if (!app) {
				trouble("MyCato did not start.");
			}
		}, DEAD_MS));
		document.body.append(script);
		setTimeout(() => {
			if (!app && $("agree-trouble").hidden) {
				say("Starting MyCato…");
			}
		}, SLOW_MS);
	}

	window.mycatoFirstScreen = {
		/**
		 * app.js runs: the page shows as it is from here on.
		 *
		 * @param notNow  () => why MyCato cannot stop just now, or ""
		 * @param letGo  async () => void, ends what would outlast the page
		 */
		running({ notNow, letGo }) {
			app = { notNow, letGo };
			$("welcome").inert = false;
			if (asking()) {
				root.classList.remove("asking");
				shut();
			}
		},
	};

	// --------------------------------------------------------- the sheet ---

	/** It is up, and what is behind it waits. */
	function raise() {
		const sheet = $("agree-sheet");

		root.classList.add("asking");
		$("welcome").inert = true;
		if (!sheet.contains(document.activeElement)) {
			sheet.focus({ preventScroll: true }); // for the keyboard, and a screen reader
		}
	}

	/** It slides shut, as index.html's styles have it (at once, for someone who wants no motion), and is gone. */
	async function shut() {
		const all = $("agree-ask");

		all.classList.add("shutting");
		await Promise.race([
			Promise.all((all.getAnimations?.({ subtree: true }) ?? []).map((going) => going.finished)).catch(() => {}),
			new Promise((resolve) => setTimeout(resolve, SHUT_MS)),
		]);
		// The keyboard's place, if it was on it: the first Cato's tab, or what the welcome message has.
		if (document.activeElement === document.body || all.contains(document.activeElement)) {
			[...document.querySelectorAll(".cato-tab-main, #welcome-add, #welcome-guide")]
				.find((el) => el.offsetParent && !el.disabled)?.focus({ preventScroll: true });
		}
		all.classList.remove("shutting");
	}

	/** Said right under the box, in the place of the note there; "" for the note. */
	function say(text) {
		$("agree-trouble-text").textContent = text;
		$("agree-trouble").hidden = !text;
		$("agree-below").classList.toggle("told", Boolean(text));
		$("agree-below").scrollIntoView({ block: "nearest" });
	}

	function trouble(text) {
		raise(); // for someone who agreed before too: the page is bare without the app
		$("agree-again").hidden = false;
		say(text);
	}

	// ------------------------------------------------------ the agreement ---

	function agree() {
		const answer = { policy: POLICY, at: new Date().toISOString() };

		try {
			localStorage.setItem(KEY, JSON.stringify(answer));
		} catch {
			given = answer; // it holds until the page is loaded again
		}
		showAnswer();
		say("");
		start();
	}

	/** Why it cannot be taken back just now, or "". */
	function notNow() {
		try {
			return app?.notNow() ?? "";
		} catch {
			return ""; // whatever is wrong with the app, it can be
		}
	}

	/** Off: the page loads again, and asks. (Agreed again meanwhile, it starts.) */
	async function stop() {
		// Whatever the app does, or fails to do: it does not go on.
		await Promise.race([
			Promise.resolve(app?.letGo()).catch(() => {}),
			new Promise((resolve) => setTimeout(resolve, LET_GO_MS)),
		]);
		location.reload();
	}

	/** Unticked. box: which of the two; note: (text) => void, says something beside it. */
	function takeBack(box, note) {
		const why = notNow();

		if (why) {
			box.checked = true;
			note(why);
			return;
		}
		given = null;
		try {
			localStorage.removeItem(KEY);
		} catch {
			// Nothing was kept, then.
		}
		showAnswer();
		stop();
	}

	let following = false;

	/** Agreed, or taken back, in another window of MyCato: the same here. */
	async function follow() {
		if (following) {
			return;
		}
		following = true;
		// An upgrade under way here is finished first.
		while (!agreed() && notNow()) {
			await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
		}
		following = false;
		showAnswer();
		if (!agreed()) {
			if (started) {
				stop();
			}
		} else if (!document.hidden) {
			start(); // else once it is looked at: the other window has the Catos meanwhile
		}
	}

	/** The boxes as the answer is, and when it was given. */
	function showAnswer() {
		const kept = read();
		const at = new Date(kept?.at ?? NaN);
		const yes = agreed();

		$("agree").checked = yes;
		$("setting-agree").checked = yes;
		$("setting-agree-when").textContent = yes && !Number.isNaN(at.getTime())
			? `You agreed on ${at.toLocaleDateString(undefined, { dateStyle: "long" })}.` : "";
	}

	// --------------------------------------------------------- the screen ---

	/** An invitation's link was opened (helper.js reads it once MyCato runs): a helper needs no Bluetooth. */
	const invited = () => /(?:^#|&)helper=/.test(location.hash);

	/** What the sheet says, for whom: data-asks, which index.html's styles go by. */
	function whom(noBluetooth) {
		const list = [];
		let catos = [];

		try {
			catos = JSON.parse(localStorage.getItem(CATOS_KEY)) ?? [];
		} catch {
			// None known, then.
		}
		if (noBluetooth && !invited()) {
			list.push("nobt"); // known before anyone agrees to anything
		}
		if (read() && !agreed()) {
			list.push("again"); // it was an earlier policy they agreed to
		}
		if (invited()) {
			list.push("helper");
		} else if (catos.length) {
			list.push("known");
		}
		try {
			if (JSON.parse(localStorage.getItem(LAYOUT_KEY))?.open === false) {
				list.push("noconsole"); // no room is kept for it then
			}
		} catch {
			// It shows, as in a new browser.
		}
		return list.join(" ");
	}

	document.addEventListener("DOMContentLoaded", () => {
		const box = $("agree");
		const setting = $("setting-agree");
		const inApp = Boolean(window.Capacitor?.isNativePlatform?.()); // the iOS app (native.js)

		// Other windows are listened to first, and the answer read again after
		// that: whatever they do from here on is seen.
		window.addEventListener("storage", (event) => {
			if (event.key === KEY || event.key === null) {
				follow();
			}
		});
		// Looked at again; or shown again by Back, as it was left.
		document.addEventListener("visibilitychange", () => {
			if (!document.hidden && !started) {
				follow();
			}
		});
		window.addEventListener("pageshow", (event) => {
			if (event.persisted) {
				follow();
			}
		});

		showAnswer(); // not what the browser puts back in a page loaded again
		box.addEventListener("change", () => (box.checked ? agree() : takeBack(box, say)));
		// Two quick presses are one answer; and as the sheet slides shut, it takes no more.
		box.closest("label").addEventListener("click", (event) => {
			if (event.detail > 1 || !asking()) {
				event.preventDefault();
			}
		});
		setting.addEventListener("change", () => {
			const note = $("setting-agree-note");

			note.textContent = "";
			if (setting.checked) {
				agree();
			} else {
				takeBack(setting, (text) => {
					note.textContent = text;
				});
			}
		});
		box.disabled = false;
		$("agree-guide").disabled = false;
		if (agreed()) {
			root.classList.remove("asking");
			start();
			return;
		}

		const noBluetooth = !navigator.bluetooth && !inApp;

		root.dataset.asks = whom(noBluetooth);
		raise();
		if (history.state?.mycato) {
			import("./back.js").catch(() => {}); // the browser's Back goes past what MyCato showed before
		}
		if (noBluetooth && !invited()) {
			// The page behind it as it will be (app.js).
			document.body.classList.add("no-bluetooth");
			$("unsupported").hidden = false;
		}
		if (inApp) {
			// In Safari, from the site: the app's own copy has nowhere to show
			// it (native.js, which sees to the other links to it).
			$("agree-policy").href = "https://cng.auli.tech/privacy.html";
		}
		$("agree-guide").addEventListener("click", async () => {
			try {
				(await import("./guide.js")).showGuide();
			} catch {
				say("The user guide could not be loaded. Check the internet connection, then try again.");
			}
		});
	});
})();
