import type { Accessor } from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Doc } from "../../../convex/_generated/dataModel";
import { SITE_TIMEZONE } from "../../../convex/lib/time.ts";
import { prefetchSpec } from "../../shared/data/queryKeeper.ts";
import { useQuery } from "../../shared/data/useQuery.ts";
import { cliCardsFrom } from "../../shared/entity/cardEntry.ts";
import type { EntityDescriptor } from "../../shared/entity/entityDescriptor.ts";
import { lazyPeek } from "../../shared/entity/lazyPeek.tsx";
import { ICONS } from "../../shared/icons.ts";
import { formatDateIn } from "../../shared/time.ts";

import { eventAttendeesQuery } from "./queries.ts";

/** `useRows` factory for the events descriptor — wraps `listEvents`. Must be
 *  called inside a component (never at module scope). */
function useRows(): Accessor<Doc<"events">[] | undefined> {
	const events = useQuery(api.events.listEvents, {});
	return events.data;
}

/** Events entity descriptor: member-visible list, board/admin attendees
 *  (gated by callers with `manage`/`Events`). */
export const eventsEntity: EntityDescriptor<Doc<"events">> = {
	key: "event",
	route: "/events",
	param: "event",
	group: "Events",
	icon: ICONS.events,
	useRows,
	label: (row) => row.name,
	detail: (row) => formatDateIn(row.startsAt, SITE_TIMEZONE),
	ability: { action: "view", subject: "Events" },
	peek: lazyPeek(() =>
		import("./EventPeek.tsx").then((module) => module.EventPeek)
	),
	prefetch: (row, canPerform) => {
		if (canPerform("manage", "Events"))
			prefetchSpec(eventAttendeesQuery, row._id);
	},
};

/** The CLI approval cards for this module's held commands, loaded on demand. */
export const loadEventCliCards = cliCardsFrom(() =>
	import("./cli/eventCliCards.tsx").then((module) => module.EVENT_CLI_CARDS)
);
