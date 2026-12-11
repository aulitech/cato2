// SPDX-License-Identifier: MIT
//
// POST /api/helper: helper sessions' invitations (netlify/lib/helper.mjs),
// kept in Netlify Blobs (store "helper-sessions", strongly consistent, so an
// answer written is the one read). Needs SESSION_SECRET, for the helper's
// account token; nothing else to set up.

import { getStore } from "@netlify/blobs";
import { account, handle, json, readJson } from "../lib/common.mjs";
import { helperAction } from "../lib/helper.mjs";

const BODY_MAX = 64 * 1024;

function blobStore() {
	const store = getStore({ name: "helper-sessions", consistency: "strong" });

	return {
		async get(key) {
			const found = await store.getWithMetadata(key, { type: "json" });

			return found ? { value: found.data, etag: found.etag } : null;
		},
		async set(key, value, { onlyIfNew, onlyIfMatch, expires }) {
			const condition = onlyIfNew ? { onlyIfNew: true } : onlyIfMatch ? { onlyIfMatch } : {};
			const result = await store.setJSON(key, value, { ...condition, metadata: { expires } });

			return result?.modified !== false;
		},
		delete: (key) => store.delete(key),
		async keys() {
			const { blobs } = await store.list();

			return Promise.all(blobs.map(async ({ key }) =>
				({ key, expires: (await store.getMetadata(key))?.metadata?.expires })));
		},
	};
}

export default handle(async (req) => {
	const body = await readJson(req, BODY_MAX);

	return json(await helperAction(body, { store: blobStore(), who: account }));
});
