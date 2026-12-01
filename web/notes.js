// SPDX-License-Identifier: MIT
//
// Release notes, as GitHub keeps them (Markdown), shown on the History tab
// (history.js): in a panel under each release, and larger in a viewer.
//
// The notes are written by whoever edits a release, so they are shown with a
// small renderer of the plain parts of Markdown that builds its HTML from
// escaped text: headings, paragraphs, lists, code, bold, italics, and links
// to http(s) addresses. Anything else, raw HTML included, shows as text, and
// HTML comments (the catalog's own block among them) are left out.

const escape = (text) => text.replace(/[&<>"']/g, (c) =>
	({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Inline Markdown of one escaped line. */
function inline(escaped) {
	const codes = [];

	return escaped
		// Code first, so that nothing inside it is touched.
		.replace(/`([^`]+)`/g, (_, code) => `\u0000${codes.push(code) - 1}\u0000`)
		.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
			 (_, label, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`)
		.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g,
			 (_, before, url) => `${before}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`)
		.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
		.replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
		.replace(/(^|\W)_([^_\s][^_]*)_(?=\W|$)/g, "$1<em>$2</em>")
		.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
}

/** The notes as HTML, safe to put in a page. */
export function renderNotes(markdown) {
	const lines = String(markdown || "").replace(/<!--[\s\S]*?-->/g, "").replace(/\r/g, "").split("\n");
	const out = [];
	let paragraph = [];
	let list = null; // "ul" or "ol"
	let code = null; // lines of a fenced block

	const flush = () => {
		if (paragraph.length) {
			out.push(`<p>${paragraph.map((line) => inline(escape(line))).join("<br>")}</p>`);
			paragraph = [];
		}
	};
	const endList = () => {
		if (list) {
			out.push(`</${list}>`);
			list = null;
		}
	};

	for (const line of lines) {
		if (code) {
			if (/^\s*```/.test(line)) {
				out.push(`<pre><code>${escape(code.join("\n"))}</code></pre>`);
				code = null;
			} else {
				code.push(line);
			}
			continue;
		}
		if (/^\s*```/.test(line)) {
			flush();
			endList();
			code = [];
			continue;
		}
		const heading = /^(#{1,6})\s+(.*)$/.exec(line);
		const item = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line);

		if (heading) {
			flush();
			endList();
			const level = Math.min(6, heading[1].length + 2);

			out.push(`<h${level}>${inline(escape(heading[2]))}</h${level}>`);
		} else if (item) {
			flush();
			const kind = /\d/.test(item[1]) ? "ol" : "ul";

			if (list !== kind) {
				endList();
				out.push(`<${kind}>`);
				list = kind;
			}
			out.push(`<li>${inline(escape(item[2]))}</li>`);
		} else if (!line.trim()) {
			flush();
			endList();
		} else if (list && /^\s+/.test(line)) {
			// A list item carried on to the next line.
			out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, ` ${inline(escape(line.trim()))}</li>`);
		} else {
			endList();
			paragraph.push(line.trim());
		}
	}
	if (code) {
		out.push(`<pre><code>${escape(code.join("\n"))}</code></pre>`);
	}
	flush();
	endList();
	return out.join("\n") || "<p>No notes.</p>";
}
