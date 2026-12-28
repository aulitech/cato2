// SPDX-License-Identifier: MIT
//
// Release notes, as GitHub keeps them (Markdown), shown under Other versions in Upgrade, on the General tab
// (history.js): in a panel under each release, and larger in a viewer. The user guide's text too (guide.js).
//
// The notes are written by whoever edits a release, so they are shown with a
// small renderer of the plain parts of Markdown that builds its HTML from
// escaped text: headings, paragraphs, lists (one inside another too), tables,
// code, bold, italics, and links to http(s) addresses. Anything else, raw HTML
// included, shows as text, and HTML comments (the catalog's own block among
// them) are left out.

/** A heading's id: "Pointer tab" is "pointer-tab" (as netlify/functions/report-assist.mjs makes it). */
export const slug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

const escape = (text) => text.replace(/[&<>"']/g, (c) =>
	({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Inline Markdown of one escaped line. anchors: see renderNotes(). */
function inline(escaped, anchors) {
	const codes = [];

	return escaped
		// Code first, so that nothing inside it is touched.
		.replace(/`([^`]+)`/g, (_, code) => `\u0000${codes.push(code) - 1}\u0000`)
		.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
			 (_, label, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`)
		.replace(/\[([^\]]+)\]\(#([a-z0-9-]+)\)/g,
			 (link, label, name) => (anchors ? `<a href="#${anchors}${name}">${label}</a>` : link))
		.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g,
			 (_, before, url) => `${before}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`)
		.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
		.replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
		.replace(/(^|\W)_([^_\s][^_]*)_(?=\W|$)/g, "$1<em>$2</em>")
		.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
}

/** A table's row: "| one | two |" is ["one", "two"]. */
const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());

/**
 * The notes as HTML, safe to put in a page. For the user guide, MyCato's own
 * text: with anchors, a prefix, links to "#name" go to the id <anchors>name;
 * with inlined, a comment such as <!-- icon: menu --> is replaced by the
 * markup inlined("icon", "menu") returns, at the start of the line it ends.
 */
export function renderNotes(markdown, { anchors = "", inlined = null } = {}) {
	const pictures = [];
	// What stands for a picture (\u0001) or a piece of code (\u0000) below is never in the text itself.
	const lines = String(markdown || "").replace(/[\u0000\u0001\r]/g, "").replace(/<!--([\s\S]*?)-->/g, (_, comment) => {
		const [, kind, name] = (inlined && /^\s*([a-z]+):\s*([a-z0-9-]+)\s*$/.exec(comment)) || [];
		const html = kind ? inlined(kind, name) : "";

		return html ? `\u0001${pictures.push(html) - 1}\u0001` : "";
	}).split("\n");
	const out = [];
	const lists = []; // those open, the outermost first: { kind ("ul" or "ol"), indent }
	let paragraph = [];
	let table = []; // its rows, as lines
	let code = null; // lines of a fenced block
	// A picture at the end of a line shows at its start. It can't be written there: GitHub takes a line that begins with a
	// comment for HTML, and shows its Markdown as it is.
	const words = (text) => inline(escape(text.replace(/^(.+?)\s*(\u0001\d+\u0001)$/, "$2 $1")), anchors);

	const flush = () => {
		if (paragraph.length) {
			out.push(`<p>${paragraph.map(words).join("<br>")}</p>`);
			paragraph = [];
		}
		if (table.length) {
			const [head, line, ...rows] = table;
			const row = (cell, text) => `<tr>${cells(text).map((value) => `<${cell}>${words(value)}</${cell.slice(0, 2)}>`).join("")}</tr>`;

			out.push(line && /^[\s|:-]+$/.test(line)
				? `<table><thead>${row('th scope="col"', head)}</thead><tbody>${rows.map((text) => row("td", text)).join("")}</tbody></table>`
				: `<p>${table.map(words).join("<br>")}</p>`);
			table = [];
		}
	};
	const endLists = (indent = -1) => {
		while (lists.length && lists.at(-1).indent > indent) {
			out.push(`</li></${lists.pop().kind}>`);
		}
	};
	const addItem = (indent, sign, text) => {
		const kind = /\d/.test(sign) ? "ol" : "ul";

		endLists(indent);
		const open = lists.at(-1);

		if (open && open.indent === indent && open.kind === kind) {
			out.push("</li>");
		} else {
			if (open && open.indent === indent) {
				endLists(indent - 1);
			}
			out.push(kind === "ol" && parseInt(sign, 10) !== 1 ? `<ol start="${parseInt(sign, 10)}">` : `<${kind}>`);
			lists.push({ kind, indent });
		}
		out.push(`<li>${words(text)}`);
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
			endLists();
			code = [];
			continue;
		}
		const heading = /^(#{1,6})\s+(.*)$/.exec(line);
		const item = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line);

		if (/^\s*\|/.test(line)) {
			if (!table.length) {
				flush();
				endLists();
			}
			table.push(line);
			continue;
		}
		if (heading) {
			flush();
			endLists();
			const level = Math.min(6, heading[1].length + 2);

			out.push(`<h${level}>${words(heading[2])}</h${level}>`);
		} else if (item) {
			flush();
			addItem(item[1].replace(/\t/g, "    ").length, item[2], item[3]);
		} else if (!line.trim()) {
			flush();
			endLists();
		} else if (lists.length && /^\s+/.test(line)) {
			// A list item carried on to the next line.
			out.push(` ${words(line.trim())}`);
		} else {
			endLists();
			if (table.length) {
				flush();
			}
			paragraph.push(line.trim());
		}
	}
	if (code) {
		out.push(`<pre><code>${escape(code.join("\n"))}</code></pre>`);
	}
	flush();
	endLists();
	return out.join("\n").replace(/\u0001(\d+)\u0001/g, (_, i) => pictures[Number(i)]) || "<p>No notes.</p>";
}
