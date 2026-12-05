// Prerender every route into static HTML after `vite build` (client) and
// `vite build --ssr` (server). Each page ships its markup plus the per-route
// head the live Framer site had; the client entry then hydrates it.
//
//   dist/index.html          /
//   dist/contact.html        /contact (Pages serves it without a trailing slash)
//   dist/404.html            anything else (Cloudflare Pages serves it with 404)
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";

import { err, ok } from "neverthrow";

const SITE = "https://thejfloor.com";
const DESCRIPTION =
	"The J floor is a private founder community in Zürich. With 150+ builders across industries, it’s a space to connect, grow, and ship, grounded in trust, momentum, and support through every stage of the startup journey.";

// Per-route head, copied from the live Framer pages: /contact had no
// description, the 404 page was noindex.
const ROUTES = [
	{ url: "/", file: "index.html", description: DESCRIPTION },
	{ url: "/contact", file: "contact.html" },
	{
		url: "/404",
		file: "404.html",
		description: DESCRIPTION,
		noindex: true,
	},
];

/**
 * @param {{ url: string; description?: string; noindex?: boolean }} route
 */
function routeHead({ url, description, noindex }) {
	const tags = [
		`<link rel="canonical" href="${SITE}${url}" />`,
		`<meta property="og:url" content="${SITE}${url}" />`,
	];
	if (description) {
		tags.push(
			`<meta name="description" content="${description}" />`,
			`<meta property="og:description" content="${description}" />`,
			`<meta name="twitter:description" content="${description}" />`
		);
	}
	if (noindex) tags.push(`<meta name="robots" content="noindex" />`);
	return tags.join("\n\t\t");
}

const distribution = new URL("../dist/", import.meta.url);
const serverDirectory = new URL("../dist-ssr/", import.meta.url);
/**
 * @typedef {object} ServerEntry
 * @property {(url: string) => { html: string, head: string }} renderRoute
 */

// The server build is made just before this script runs, so it is imported by
// URL and typed here.
/** @type {ServerEntry} */
// eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- a dynamic import by URL is untyped; ServerEntry types it
const server = await import(new URL("entry-server.js", serverDirectory).href);
const { renderRoute } = server;
const template = await readFile(new URL("index.html", distribution), "utf8");

/**
 * The finished page for a route, or an `Err` naming a placeholder left in it.
 * @param {{ url: string; file: string; description?: string; noindex?: boolean }} route
 */
function buildPage(route) {
	const { html, head } = renderRoute(route.url);
	const page = template
		.replace("<!--route-head-->", `${routeHead(route)}\n\t\t${head}`)
		.replace("<!--app-html-->", html);
	return page.includes("<!--app-html-->") ||
		page.includes("<!--route-head-->")
		? err(`prerender: placeholder left in ${route.file}`)
		: ok(page);
}

let failure;
for (const route of ROUTES) {
	const built = buildPage(route);
	if (built.isErr()) {
		failure = built.error;
		break;
	}
	const out = new URL(route.file, distribution);
	await mkdir(new URL(".", out), { recursive: true });
	await writeFile(out, built.value);
	process.stdout.write(`prerendered ${route.url} -> dist/${route.file}\n`);
}

if (failure) {
	process.stderr.write(`${failure}\n`);
	process.exitCode = 1;
} else await rm(serverDirectory, { recursive: true, force: true });
