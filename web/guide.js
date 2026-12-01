// SPDX-License-Identifier: MIT
//
// The user guide (guide.md), shown from the menu and from the Help tab, where
// Claude points at its sections. One Markdown file serves both: the page
// renders it here (notes.js), and the server gives it to Claude
// (netlify/functions/report-assist.mjs).

import { renderNotes } from "./notes.js";

const $ = (id) => document.getElementById(id);
const PREFIX = "guide-";

let loading = null;

function load() {
	loading ||= fetch("guide.md", { cache: "no-cache" })
		.then((response) => {
			if (!response.ok) {
				throw new Error(String(response.status));
			}
			return response.text();
		})
		.then((markdown) => {
			const body = $("guide-text");
			const contents = $("guide-contents");

			// The page's own heading names it already.
			body.innerHTML = renderNotes(markdown.replace(/^# .*$/m, ""), { anchors: PREFIX });
			contents.replaceChildren(...[...body.querySelectorAll(`[id^="${PREFIX}"]`)].map((heading) => {
				const button = document.createElement("button");

				button.type = "button";
				button.className = "small";
				button.textContent = heading.textContent;
				button.addEventListener("click", () => heading.scrollIntoView({ block: "start", behavior: "smooth" }));
				return button;
			}));
		})
		.catch((err) => {
			loading = null;
			throw err;
		});
	return loading;
}

/** Opens the guide, at a section (its id, as the server names it) if given. */
export async function showGuide(section) {
	const page = $("page-guide");

	if (!page.open) {
		page.showModal();
	}
	try {
		await load();
	} catch {
		$("guide-text").textContent = "The user guide could not be loaded. Check the internet connection and try again.";
		return;
	}
	const target = section && document.getElementById(PREFIX + section);

	if (target) {
		target.scrollIntoView({ block: "start" });
	} else {
		page.scrollTop = 0;
	}
}
