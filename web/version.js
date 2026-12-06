// SPDX-License-Identifier: MIT
//
// The web app's version: major.minor.patch. It changes only when files under
// web/ or netlify/, or netlify.toml, do (they are deployed together), and is
// separate from the firmware's (VERSION at the top of the repository). A plain
// script, so that the page and the service worker can both load it.

self.MYCATO_VERSION = "0.12.11";
