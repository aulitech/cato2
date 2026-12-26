// SPDX-License-Identifier: MIT
//
// POST /api/archive: the online archive of Catos' backups (docs/archive.md,
// netlify/lib/archive.mjs), kept in Netlify Blobs (store "archive", strongly
// consistent, so a save is what the next one reads). Needs ARCHIVE_KEY, the
// site's private key: without it, online backup is not offered. With
// SESSION_SECRET, a backup notes who was signed in, and they can find it later,
// without the Cato.
//
// Anyone can make up a Cato and send its backup: nothing on the site can tell a
// made-up one from a new one. The limit keeps that from filling the store. A
// save is two requests, so it leaves room for a clinic's Catos behind one address.

import { getStore } from "@netlify/blobs";
import { archiveAction } from "../lib/archive.mjs";
import { account, env, handle, json, readJson } from "../lib/common.mjs";

const BODY_MAX = 32 * 1024;

function blobStore() {
	const store = getStore({ name: "archive", consistency: "strong" });

	return {
		async get(key) {
			const found = await store.getWithMetadata(key, { type: "json" });

			return found ? { value: found.data, etag: found.etag } : null;
		},
		async set(key, value, { onlyIfNew, onlyIfMatch, expires }) {
			const condition = onlyIfNew ? { onlyIfNew: true } : { onlyIfMatch };

			try {
				const result = await store.setJSON(key, value, { ...condition, metadata: { expires } });

				return result?.modified !== false;
			} catch (err) {
				// Deleted since it was read: Netlify answers that with an error, not as a change.
				if (onlyIfMatch && !await store.getMetadata(key)) {
					return false;
				}
				throw err;
			}
		},
		delete: (key) => store.delete(key),
		async keys(prefix, max, { expires = false } = {}) {
			const { blobs } = await store.list({ prefix });

			return Promise.all(blobs.slice(0, max).map(async ({ key }) => ({
				key, ...(expires && { expires: (await store.getMetadata(key))?.metadata?.expires }),
			})));
		},
	};
}

export default handle(async (req) =>
	json(await archiveAction(await readJson(req, BODY_MAX), { store: blobStore(), who: account, key: env("ARCHIVE_KEY") })));

export const config = {
	path: "/api/archive", // Netlify limits only a function that names its path
	rateLimit: { windowLimit: 100, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
