import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { render } from "../dist-ssr/entry-server.js";
import { httpLink } from "../src/content.ts";
import { assemblePage } from "../src/prerenderPage.ts";
const template = await readFile("dist/index.html", "utf8");
const now = Date.now();
async function loadEvents() {
	// Only an absolute http(s) URL; anything else (unset, relative) means no events.
	const url = httpLink(process.env.WEBSITE_EVENTS_URL);
	if (!url) return [];
	try {
		const res = await fetch(url);
		if (!res.ok) return [];
		const parsed = await res.json();
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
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
