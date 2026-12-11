// SPDX-License-Identifier: MIT
//
// POST /api/helper: helper sessions' invitations (netlify/lib/helper.mjs),
// kept in Netlify Blobs (store "helper-sessions", strongly consistent, so an
// answer written is the one read). Needs SESSION_SECRET, for the helper's
// account token.
//
// With CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_KEY_API_TOKEN (a TURN key,
// Cloudflare dashboard › Realtime › TURN Server), signed-in pages also get
// credentials for Cloudflare's TURN relay, good for RELAY_TTL_S: the way
// through when the two browsers cannot reach each other directly.
//
// HELPER_DIAGNOSTICS_ACCOUNTS: the verified email addresses, separated by
// commas, of the accounts MyCato's diagnostics sign in with
// (tools/diagnose). Without it, no diagnostics.

import { getStore } from "@netlify/blobs";
import { account, env, handle, json, readJson } from "../lib/common.mjs";
import { helperAction } from "../lib/helper.mjs";

const BODY_MAX = 64 * 1024;
const RELAY_TTL_S = 6 * 3600; // longer than any session

async function relay() {
	const id = env("CLOUDFLARE_TURN_KEY_ID");
	const token = env("CLOUDFLARE_TURN_KEY_API_TOKEN");

	if (!id || !token) {
		return null;
	}
	const response = await fetch(
		`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`, {
			method: "POST",
			headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
			body: JSON.stringify({ ttl: RELAY_TTL_S }),
		});

	if (!response.ok) {
		console.error("helper: Cloudflare TURN answered", response.status);
		return null; // directly, then
	}
	const { iceServers } = await response.json();

	return Array.isArray(iceServers) ? iceServers : null;
}

function blobStore() {
	const store = getStore({ name: "helper-sessions", consistency: "strong" });

	return {
		async get(key) {
			const found = await store.getWithMetadata(key, { type: "json" });

			return found ? { value: found.data, etag: found.etag } : null;
		},
		async set(key, value, { onlyIfNew, onlyIfMatch, expires, diag = false }) {
			const condition = onlyIfNew ? { onlyIfNew: true } : onlyIfMatch ? { onlyIfMatch } : {};
			const result = await store.setJSON(key, value, { ...condition, metadata: { expires, diag } });

			return result?.modified !== false;
		},
		delete: (key) => store.delete(key),
		async keys() {
			const { blobs } = await store.list();

			return Promise.all(blobs.map(async ({ key }) => {
				const metadata = (await store.getMetadata(key))?.metadata;

				return { key, expires: metadata?.expires, diag: metadata?.diag === true };
			}));
		},
	};
}

export default handle(async (req) => {
	const body = await readJson(req, BODY_MAX);

	const diagnostics = (env("HELPER_DIAGNOSTICS_ACCOUNTS") || "").split(",");

	return json(await helperAction(body, { store: blobStore(), who: account, relay, diagnostics }));
});
