import { generateHydrationScript, renderToString } from "solid-js/web";

import { App } from "./App.tsx";
import { parseHouseEvents } from "./content.ts";
import { pageMeta, site } from "./site.ts";
/** `events` is the app's raw JSON list; malformed rows are dropped. */
export function render(path: string, now: number, events: unknown) {
	const meta = pageMeta(path);
	const isStub = path === "/404" || path === "/window";
	const canonical = isStub
		? ""
		: `<link rel="canonical" href="${site.origin}${path}">`;
	return {
		html: renderToString(() => (
			<App
				path={path}
				now={now}
				events={parseHouseEvents(events) ?? []}
			/>
		)),
		head: `${generateHydrationScript()}<title>${meta.title}</title><meta name="description" content="${meta.description}"><meta property="og:title" content="${meta.title}"><meta property="og:description" content="${meta.description}"><meta property="og:type" content="website">${canonical}${isStub ? '<meta name="robots" content="noindex">' : ""}`,
	};
}
