// MyCato: small logos for the TV tab's app buttons (tvshortcuts.js).
//
// A button shows the logo chosen for it in its editor (its logo: an id
// below, or "" for none). One that has none chosen (the default ones) shows a
// logo when its name is a service listed here (case, spaces and "+" don't
// matter), and its name as text otherwise. The editor suggests logos from
// the name typed in (suggestLogos). A button may instead have a picture (its
// image: a PNG or JPEG data URL), an app icon found on the web by the editor's
// Find on the web (netlify/functions/logo-search.mjs); it shows that. Logos are Simple
// Icons marks (https://simpleicons.org, CC0); services Simple Icons has no
// mark for get their name in their colours instead. The marks are the
// services' trademarks, shown only to say which app a button opens.

/** A name as the table below keys it: "Disney+" is "disneyplus". */
export const logoKey = (name) => String(name || "").toLowerCase().replace(/\+/g, "plus").replace(/[^a-z0-9]/g, "");

const LOGOS = [
	{ id: "youtube", title: "YouTube", keys: ["youtube"], bg: "#ffffff", fg: "#ff0000", path: "M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" },
	{ id: "netflix", title: "Netflix", keys: ["netflix"], bg: "#000000", fg: "#e50914", path: "m5.398 0 8.348 23.602c2.346.059 4.856.398 4.856.398L10.113 0H5.398zm8.489 0v9.172l4.715 13.33V0h-4.715zM5.398 1.5V24c1.873-.225 2.81-.312 4.715-.398V14.83L5.398 1.5z" },
	{ id: "disneyplus", title: "Disney+", keys: ["disneyplus", "disney"], bg: "#0e2a6b", fg: "#ffffff", text: "Disney+" },
	{ id: "hbomax", title: "HBO Max", keys: ["hbomax", "max", "hbo"], bg: "#002be7", fg: "#ffffff", text: "HBO Max" },
	{ id: "hulu", title: "Hulu", keys: ["hulu"], bg: "#0b0c0f", fg: "#1ce783", text: "hulu" },
	{ id: "primevideo", title: "Prime Video", keys: ["primevideo", "prime", "amazonprimevideo", "amazonprime"], bg: "#0f171e", fg: "#33b8ff", text: "prime video" },
	{ id: "appletv", title: "Apple TV", keys: ["appletv", "appletvplus"], bg: "#000000", fg: "#ffffff", wide: true, path: "M20.57 17.735h-1.815l-3.34-9.203h1.633l2.02 5.987c.075.231.273.9.586 2.012l.297-.997.33-1.006 2.094-6.004H24zm-5.344-.066a5.76 5.76 0 0 1-1.55.207c-1.23 0-1.84-.693-1.84-2.087V9.646h-1.063V8.532h1.121V7.081l1.476-.602v2.062h1.707v1.113H13.38v5.805c0 .446.074.75.214.932.14.182.396.264.75.264.207 0 .495-.041.883-.115zm-7.29-5.343c.017 1.764 1.55 2.358 1.567 2.366-.017.042-.248.842-.808 1.658-.487.71-.99 1.418-1.79 1.435-.783.016-1.03-.462-1.93-.462-.89 0-1.17.445-1.913.478-.758.025-1.344-.775-1.838-1.484-.998-1.451-1.765-4.098-.734-5.88.51-.89 1.426-1.451 2.416-1.46.75-.016 1.468.512 1.93.512.461 0 1.327-.627 2.234-.536.38.016 1.452.157 2.136 1.154-.058.033-1.278.743-1.27 2.219M6.468 7.988c.404-.495.685-1.18.61-1.864-.585.025-1.294.388-1.723.883-.38.437-.71 1.138-.619 1.806.652.05 1.328-.338 1.732-.825Z" },
	{ id: "peacock", title: "Peacock", keys: ["peacock"], bg: "#000000", fg: "#ffffff", text: "peacock" },
	{ id: "paramountplus", title: "Paramount+", keys: ["paramountplus", "paramount"], bg: "#0064ff", fg: "#ffffff", path: "M16.347 21.373c.057-.084.151-.314-.025-.74l-.53-1.428c-.073-.182.084-.293.19-.173 0 0 1.004 1.157 1.264 1.64l.495.822c.425.028 1.6.06 2.732.06a3.26 3.26 0 0 1-.316-.364c-1.93-2.392-3.154-3.724-3.166-3.737-.391-.426-.572-.508-.87-.643a4.82 4.82 0 0 1-.138-.065v.364c0 .047-.057.073-.086.022l-2.846-5.001a1.598 1.598 0 0 0-.508-.587l-.277-.194-1.354 3.123c.212 0 .354.216.27.409l-1.25 2.893h1.147c.443 0 .883.087 1.294.255l.302.125s-.913 1.878-.913 2.867c0 .181.028.362.075.534h2.104l-.096-.595s1.266.294 2.502.413M12 2.437c-6.627 0-12 5.373-12 12 0 2.669.873 5.133 2.346 7.126.503-.218.783-.542.983-.791l2.234-2.858a.467.467 0 0 1 .179-.138l.336-.146 3.674-4.659.534-.417 1.094-1.524a.482.482 0 0 1 .101-.102l.478-.347a.34.34 0 0 1 .398-.004l.578.407c.308.216.557.504.726.84l2.322 4.077c.051.09.09.129.182.174.454.227.732.268 1.33.913.277.304 1.495 1.666 3.203 3.784.236.318.538.588.963.783A11.948 11.948 0 0 0 24 14.437c0-6.627-5.373-12-12-12M3.236 15.1l-.778-.253-.48.662v-.818l-.778-.253.778-.253v-.818l.48.662.778-.253-.48.662Zm-.185 2.676-.252.778-.253-.778h-.818l.661-.481-.253-.777.663.48.66-.48-.252.777.662.481Zm.156-6.195.253.778-.661-.48-.663.48.253-.778-.66-.48h.817l.253-.778.252.777h.818Zm1.314-1.76L4.04 9.16l-.778.253.48-.661-.48-.663.778.254.48-.662v.818l.778.253-.777.252Zm2.045-2.862-.253.777-.252-.777h-.818l.662-.48-.253-.778.661.48.661-.48-.252.777.662.48Zm2.577-1.313-.48.661V5.49l-.779-.254.778-.253v-.817l.48.66.78-.253-.481.663.48.66zm3.265-.75.253.778-.661-.48-.662.48.252-.777-.66-.481h.818L12 3.637l.252.778h.818zm2.93.595v.816l-.481-.661-.777.252.48-.662-.48-.662.777.253.48-.66v.817l.779.252zm5.426 8.285.778.253.48-.662v.818l.778.253-.778.253v.818l-.48-.662-.778.253.48-.662zm-3.077-6.04-.253-.777h-.818l.662-.48-.253-.778.662.48.662-.48-.254.778.662.48h-.818zm1.792 2.086v-.818l-.777-.252.777-.253V7.68l.481.662.777-.254-.48.663.48.66-.777-.252zm1.469 1.278.253-.777.254.777h.816l-.66.481.252.778-.662-.48-.661.48.253-.778-.662-.48zm.506 6.676-.253.778-.253-.778h-.817l.662-.481-.253-.777.66.48.663-.48-.253.777.661.481zm-12.08-.615.76-1.588c.024-.048-.032-.108-.067-.067l-.664.668c-.313.329-.847 1.25-.95 1.421l-.808 1.335a.109.109 0 0 1 .1.162l-.739 1.238c-.18.309.145.523.189.452 1.157-1.868 1.832-1.719 1.832-1.719l.387-.897c.022-.047-.001-.1-.05-.12-.12-.05-.316-.27.01-.885z" },
];

/** The logo for an app button's name, or null. */
export function appLogo(name) {
	const key = logoKey(name);
	return LOGOS.find((logo) => logo.keys.includes(key)) || null;
}

/** A logo by its id, or null. */
export const logoById = (id) => LOGOS.find((logo) => logo.id === id) || null;

const IMAGE_MAX = 60_000; // characters of data URL: an app icon is ~10 k

/** A picture a button may show: a small PNG or JPEG data URL. */
export const goodImage = (image) => typeof image === "string" && image.length <= IMAGE_MAX
	&& /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(image);

/** A logo for a picture: shown as it is. */
export const imageLogo = (image, title) => ({ id: "", title, image, bg: "transparent", fg: "inherit" });

/**
 * An app button's logo: its picture, else the one chosen in its editor
 * (logo "" is none), else the one its name matches.
 */
export function buttonLogo(shortcut) {
	if (goodImage(shortcut.image)) {
		return imageLogo(shortcut.image, shortcut.name);
	}
	if (typeof shortcut.logo === "string") {
		return logoById(shortcut.logo);
	}
	return appLogo(shortcut.name);
}

/**
 * Logos for a name being typed, best first: the exact match, then those it
 * begins, then those it is part of or that are part of it. Any word of the
 * name counts, so "Netflix kids" suggests Netflix. Empty for a name of less
 * than 2 letters or one that matches none.
 */
export function suggestLogos(name) {
	const whole = logoKey(name);
	const words = String(name || "").split(/\s+/).map(logoKey).filter((w) => w.length >= 2);
	const rank = (logo) => {
		let best = 0;

		for (const key of logo.keys) {
			if (key === whole) {
				return 4;
			}
			if (whole.length >= 2 && key.startsWith(whole)) {
				best = Math.max(best, 3);
			}
			if (whole.length >= 3 && (whole.includes(key) || key.includes(whole))) {
				best = Math.max(best, 2);
			}
			if (words.some((w) => key === w || (w.length >= 3 && key.startsWith(w)))) {
				best = Math.max(best, 1);
			}
		}
		return best;
	};

	return LOGOS.map((logo) => [rank(logo), logo]).filter(([r]) => r > 0)
		.sort((a, b) => b[0] - a[0]).map(([, logo]) => logo);
}

/** Every logo, in the table's order. */
export const allLogos = () => [...LOGOS];

/**
 * Fills a button with the logo: an SVG mark, or the name in the service's
 * colours. The button keeps the app's name as its accessible name and title.
 */
export function showLogo(button, logo, name) {
	const NS = "http://www.w3.org/2000/svg";

	button.classList.add("app-logo");
	button.style.setProperty("--logo-bg", logo.bg);
	button.style.setProperty("--logo-fg", logo.fg);
	button.setAttribute("aria-label", name);
	button.title = name;
	if (logo.image) {
		const img = document.createElement("img");

		img.src = logo.image;
		img.alt = "";
		img.className = "app-logo-image";
		img.draggable = false;
		button.replaceChildren(img);
	} else if (logo.path) {
		const svg = document.createElementNS(NS, "svg");
		const path = document.createElementNS(NS, "path");

		svg.setAttribute("viewBox", "0 0 24 24");
		svg.classList.toggle("wide", Boolean(logo.wide)); // a wordmark: room to read it
		svg.setAttribute("aria-hidden", "true");
		svg.setAttribute("focusable", "false");
		path.setAttribute("d", logo.path);
		svg.append(path);
		button.replaceChildren(svg);
	} else {
		const text = document.createElement("span");

		text.className = "app-logo-text";
		text.setAttribute("aria-hidden", "true");
		text.textContent = logo.text;
		button.replaceChildren(text);
	}
}
