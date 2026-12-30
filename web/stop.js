// SPDX-License-Identifier: MIT
//
// Cancel, for something that takes long: an upgrade, a file, an online backup, a
// report. It is asked at every step whether it goes on (check()), and what it
// waits for is given up at once (race(), signal). From where ending it would do
// harm, or no longer can, it says so with can(false): Cancel is then off.
//
// The short waits for an answer of the Cato's are waiting.js.

import { Cancelled } from "./shell.js";

const SETTLE_MS = 400; // a press sooner may be the second half of a double one, on what started it
const TIP = "Stop this";
const LATE = "It can no longer be stopped: wait until it is done";

const shown = new WeakMap(); // a button -> the Stop it is for now

export class Stop {
	/** button: its Cancel, shown from now to end(). Without: cancel() is called for it. */
	constructor(button = null) {
		this.given = false; // Cancel was pressed
		this.may = true;
		this.told = new Set();
		this.abort = new AbortController();
		this.signal = this.abort.signal;
		this.button = button;
		this.since = performance.now();
		if (button) {
			shown.set(button, this);
			button.onclick = (event) => {
				if (event.timeStamp - this.since > SETTLE_MS) {
					this.cancel();
				}
			};
			button.hidden = false;
			this.show();
		}
	}

	show() {
		if (this.button && shown.get(this.button) === this) {
			this.button.disabled = !this.may || this.given;
			this.button.title = this.may ? TIP : LATE;
		}
	}

	/** Whether it can be ended now. */
	can(may) {
		this.may = may;
		this.show();
	}

	cancel() {
		if (this.given || !this.may) {
			return;
		}
		this.given = true;
		this.show();
		this.abort.abort();
		for (const tell of [...this.told]) {
			tell();
		}
	}

	/** Told once, at Cancel. Returns a function that ends that. */
	onCancel(tell) {
		this.told.add(tell);
		return () => this.told.delete(tell);
	}

	/** Throws once it is cancelled. */
	check() {
		if (this.given) {
			throw new Cancelled();
		}
	}

	/** As the promise, or Cancelled at once at Cancel, whatever becomes of the promise. */
	async race(promise) {
		let end = () => {};

		promise.catch?.(() => {}); // given up, nobody waits for it
		try {
			this.check();
			return await Promise.race([promise, new Promise((resolve, reject) => {
				end = this.onCancel(() => reject(new Cancelled()));
			})]);
		} finally {
			end();
		}
	}

	/** It is over: the button goes, unless it is another's by now. */
	end() {
		if (this.button && shown.get(this.button) === this) {
			shown.delete(this.button);
			this.button.hidden = true;
			this.button.onclick = null;
		}
	}
}

/** For what nobody can cancel: the same, and it always goes on. */
export const NO_STOP = { given: false, signal: null, can() {}, check() {}, race: (promise) => promise, onCancel: () => () => {}, end() {} };
