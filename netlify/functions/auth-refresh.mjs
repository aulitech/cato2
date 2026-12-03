// SPDX-License-Identifier: MIT
//
// POST /api/auth-refresh: a new account token for the sign-in an old one
// holds, so that a user stays signed in until they sign out. The page asks
// for one whenever its token is more than a day old (web/account.js). The
// old token may have expired, but must have been signed by this site, and its
// sign-in must not be from before ACCOUNT_NOT_BEFORE. Its name and addresses
// are carried over as they are: nothing is asked of GitHub or Google.

import { accountToken, handle, HttpError, json, readJson, renewable } from "../lib/common.mjs";

export default handle(async (req) => {
	const body = await readJson(req, 16_384);
	const payload = renewable(body.account);

	if (!payload) {
		throw new HttpError(401, "Sign in again (Settings › Account).");
	}
	const { provider = "github", login, name, emails, auth, iat } = payload;

	return json({ account: accountToken({ provider, login, name, emails: Array.isArray(emails) ? emails : [], auth: auth ?? iat }) });
});
