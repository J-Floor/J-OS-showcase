import path from "node:path";

import { createServer, type ViteDevServer } from "vite";
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";

import type { WebsiteEvent } from "./content.ts";
import { assemblePage } from "./prerenderPage.ts";

type ServerEntry = typeof import("./entry-server.tsx");

const renderedAt = Date.parse("2026-11-15T12:00:00Z");
const prerendered: WebsiteEvent = {
	name: "Prerendered gathering",
	startsAt: Date.parse("2026-12-03T17:00:00Z"),
	endsAt: Date.parse("2026-12-03T19:00:00Z"),
	link: "https://example.com/r",
};
const fresh: WebsiteEvent = {
	name: "Fresh gathering",
	startsAt: Date.parse("2026-12-10T17:00:00Z"),
	endsAt: Date.parse("2026-12-10T19:00:00Z"),
};

const siteRoot = path.resolve(import.meta.dirname, "..");
let vite: ViteDevServer;
let serverEntry: ServerEntry;

beforeAll(async () => {
	// The real server build of the page, as `scripts/prerender.mjs` runs it.
	vite = await createServer({
		configFile: path.join(siteRoot, "vite.config.ts"),
		root: siteRoot,
		logLevel: "silent",
		appType: "custom",
		server: { middlewareMode: true, hmr: false, ws: false },
	});
	serverEntry = (await vite.ssrLoadModule(
		"/src/entry-server.tsx"
	)) as ServerEntry;
	// Transform the client entry here, so that no test pays for it inside its
	// own timeout. With no #root in the document, importing it does nothing.
	await import("./entry-client.tsx");
	vi.resetModules();
}, 60_000);
afterAll(async () => {
	await vite.close();
});
beforeEach(() => {
	// Reduced motion: the page hydrates without starting its animations.
	vi.stubGlobal("matchMedia", () => ({
		matches: true,
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
	}));
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
	document.body.innerHTML = "";
});

/** The page as `scripts/prerender.mjs` writes it, mounted in jsdom. */
function mountPrerendered(events: unknown[] = [prerendered]) {
	const { html, head } = serverEntry.render("/", renderedAt, events);
	// jsdom does not run inline scripts; run the hydration bootstrap by hand.
	const bootstrap = /<script>([\s\S]*?)<\/script>/u.exec(head)?.[1] ?? "";
	/* oxlint-disable no-implied-eval -- runs the prerender's own inline hydration script */
	// oxlint-disable-next-line eslint/no-new-func -- runs the prerender's own inline hydration script
	(new Function(bootstrap) as () => void)();
	/* oxlint-enable no-implied-eval */
	document.body.innerHTML = assemblePage('<div id="root"><!--app--></div>', {
		head: "",
		html,
		renderedAt,
		events,
	});
	const header = document.querySelector("header");
	if (!header) throw new Error("prerendered page has no header");
	return header;
}
async function settle() {
	await vi.waitFor(() => {
		expect(fetch).toHaveBeenCalled();
	});
	await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("client entry", () => {
	it("hydrates the prerendered page in place and then shows the fresh list", async () => {
		const header = mountPrerendered();
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(Response.json([fresh]))
		);
		await import("./entry-client.tsx");
		expect(document.querySelector("header")).toBe(header);
		await vi.waitFor(() => {
			expect(document.body.textContent).toContain("Fresh gathering");
		});
		expect(document.querySelector("header")).toBe(header);
		expect(document.body.textContent).not.toContain(
			"Prerendered gathering"
		);
	});

	it("keeps the very same cards when the refresh brings the same list", async () => {
		const coming: WebsiteEvent = {
			...prerendered,
			startsAt: Date.parse("2099-12-03T17:00:00Z"),
			endsAt: Date.parse("2099-12-03T19:00:00Z"),
		};
		mountPrerendered([coming]);
		const card = document.querySelector("#events li");
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(Response.json([coming]))
		);
		await import("./entry-client.tsx");
		await settle();
		expect(card).not.toBeNull();
		expect(document.querySelector("#events li")).toBe(card);
	});

	it("keeps the prerendered list when the refresh is not OK", async () => {
		mountPrerendered();
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(new Response("", { status: 503 }))
		);
		await import("./entry-client.tsx");
		await settle();
		expect(document.body.textContent).toContain("Prerendered gathering");
	});

	it("keeps the prerendered list when the refresh fails", async () => {
		mountPrerendered();
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
		await import("./entry-client.tsx");
		await settle();
		expect(document.body.textContent).toContain("Prerendered gathering");
	});

	it("advances the clock even when the refresh fails", async () => {
		// Ends after the prerender but before the real clock.
		const endedSince: WebsiteEvent = {
			name: "Ended since the build",
			startsAt: renderedAt + 1000,
			endsAt: renderedAt + 2000,
		};
		mountPrerendered([endedSince]);
		expect(document.querySelector('[data-past="false"]')).not.toBeNull();
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
		await import("./entry-client.tsx");
		await vi.waitFor(() => {
			expect(document.querySelector('[data-past="true"]')).not.toBeNull();
		});
	});

	it("falls back to no events when the prerendered JSON is invalid", async () => {
		const header = mountPrerendered([]);
		const root = document.getElementById("root");
		if (!root) throw new Error("no root");
		root.dataset.events = "{not json";
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
		await import("./entry-client.tsx");
		await settle();
		expect(document.querySelector("header")).toBe(header);
		expect(document.body.textContent).not.toContain(
			"Prerendered gathering"
		);
	});

	it("prerenders and hydrates past a malformed row", async () => {
		const header = mountPrerendered([
			null,
			{ name: "Broken", startsAt: "soon", endsAt: 1 },
			prerendered,
		]);
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
		await import("./entry-client.tsx");
		await settle();
		expect(document.querySelector("header")).toBe(header);
		expect(document.body.textContent).toContain("Prerendered gathering");
		expect(document.body.textContent).not.toContain("Broken");
	});

	it("bounds the refresh with a timeout", async () => {
		mountPrerendered();
		const fetchMock = vi.fn().mockResolvedValue(Response.json([fresh]));
		vi.stubGlobal("fetch", fetchMock);
		await import("./entry-client.tsx");
		await settle();
		const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
		expect(init?.signal).toBeInstanceOf(AbortSignal);
	});
});
