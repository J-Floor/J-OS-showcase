import { Result, ResultAsync } from "neverthrow";
import { createSignal } from "solid-js";
import { hydrate, render } from "solid-js/web";

import { App } from "./App.tsx";
import { type HouseEvent, parseHouseEvents } from "./content.ts";

const REFRESH_TIMEOUT_MS = 8000;

const parsePrerenderedEvents = Result.fromThrowable(
	(raw: string | undefined): HouseEvent[] =>
		parseHouseEvents(JSON.parse(raw ?? "[]")) ?? []
);
function prerenderedEvents(raw: string | undefined): HouseEvent[] {
	return parsePrerenderedEvents(raw).unwrapOr([]);
}
const requestEvents = ResultAsync.fromThrowable(
	async (): Promise<HouseEvent[] | undefined> => {
		const response = await fetch("/api/events", {
			signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
		});
		return response.ok
			? parseHouseEvents(await response.json())
			: undefined;
	},
	(cause) => cause
);
/** The current list from the site's events proxy; `undefined` on any failure, so the prerendered list stays. */
async function fetchEvents(): Promise<HouseEvent[] | undefined> {
	const result = await requestEvents();
	return result.unwrapOr(undefined);
}
const root = document.getElementById("root");
if (root) {
	// The refresh usually brings the same list: the cards then stay as they are.
	const [events, setEvents] = createSignal(
		prerenderedEvents(root.dataset.events),
		{
			equals: (shown, fresh) =>
				JSON.stringify(shown) === JSON.stringify(fresh),
		}
	);
	const path = location.pathname.replace(/\/$/, "") || "/";
	// Hydrate with the prerender time so markup matches, then advance it.
	const [now, setNow] = createSignal(
		Number(root.dataset.renderedAt) || Date.now()
	);
	// No wrapper component: the server renders <App> at the top level, and an
	// extra component level shifts every hydration key so nothing matches.
	(root.dataset.renderedAt ? hydrate : render)(
		() => <App path={path} now={now()} events={events()} />,
		root
	);
	if (path === "/")
		void fetchEvents().then((fresh) => {
			setNow(Date.now());
			if (fresh) setEvents(fresh);
		});
}
