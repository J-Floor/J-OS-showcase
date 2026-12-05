import { readFile, writeFile, mkdir, rm } from "node:fs/promises";

import { ResultAsync } from "neverthrow";

import { httpLink } from "../src/content.ts";
import { assemblePage } from "../src/prerenderPage.ts";

/**
 * @typedef {object} ServerEntry
 * @property {(path: string, now: number, events: unknown) => { html: string, head: string }} render
 */

// The server build is made just before this script runs, so it is imported by
// URL and typed here.
/** @type {ServerEntry} */
// eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- a dynamic import by URL is untyped; ServerEntry types it
const server = await import(
	new URL("../dist-ssr/entry-server.js", import.meta.url).href
);
const { render } = server;
const template = await readFile("dist/index.html", "utf8");
const now = Date.now();
const fetchEvents = ResultAsync.fromThrowable(
	/** @param {string} url */
	async (url) => {
		const response = await fetch(url);
		if (!response.ok) return [];
		/** @type {unknown} */
		const parsed = await response.json();
		return Array.isArray(parsed) ? /** @type {unknown[]} */ (parsed) : [];
	},
	(cause) => cause
);
async function loadEvents() {
	// Only an absolute http(s) URL; anything else (unset, relative) means no events.
	const url = httpLink(process.env.WEBSITE_EVENTS_URL);
	const result = url ? await fetchEvents(url) : undefined;
	return result?.unwrapOr([]) ?? [];
}
const events = await loadEvents();
for (const path of ["/", "/contact", "/window", "/404"]) {
	const { html, head } = render(path, now, events);
	const page = assemblePage(template, {
		head,
		html,
		renderedAt: now,
		events,
	});
	if (path === "/contact" || path === "/window") {
		await mkdir(`dist${path}`, { recursive: true });
		await writeFile(`dist${path}/index.html`, page);
	} else
		await writeFile(
			path === "/" ? "dist/index.html" : "dist/404.html",
			page
		);
}
await rm("dist-ssr", { recursive: true });
