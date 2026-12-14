import { useSearchParams } from "@solidjs/router";
import {
	createComputed,
	createMemo,
	createSignal,
	type Accessor,
} from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { PerkRequestRow } from "../../../convex/perkRequests.ts";
import type { PerkRow } from "../../../convex/perks.ts";
import { isRecordId } from "../../lib/recordId.ts";
import { prefetchSpec } from "../../shared/data/queryKeeper.ts";
import { useQuery } from "../../shared/data/useQuery.ts";
import { cliCardsFrom } from "../../shared/entity/cardEntry.ts";
import type { EntityDescriptor } from "../../shared/entity/entityDescriptor.ts";
import { lazyPeek } from "../../shared/entity/lazyPeek.tsx";
import { PEEK_PARAM, parsePeek } from "../../shared/entity/peekParam.ts";
import { ICONS } from "../../shared/icons.ts";

import { perkRequestsForPerkQuery } from "./queries.ts";
import {
	perkRequestQuery,
	prefetchRequestSheet,
} from "./requests/requestQueries.ts";

/** The perks the viewer's table lists: what `listPerks` returns, which the
 *  backend narrows to what this viewer may see. Called inside a component. */
function usePerkRows(): Accessor<PerkRow[] | undefined> {
	const perks = useQuery(api.perks.listPerks, {});
	return () => perks.data();
}

/** Warms what a perk's sheet reads for the board alone: its request list.
 *  For a viewer who manages perks: the descriptor checks, and the Requests
 *  tab is the board's. */
export function prefetchPerkSheet(perkId: Id<"perks">): void {
	prefetchSpec(perkRequestsForPerkQuery, perkId);
}

/** Perks entity descriptor: every community tier finds and opens perks;
 *  the board's request list is warmed only for a viewer who manages
 *  perks, the one who sees it. */
export const perksEntity: EntityDescriptor<PerkRow> = {
	key: "perk",
	route: "/perks",
	param: "perk",
	group: "Perks",
	icon: ICONS.perks,
	useRows: usePerkRows,
	label: (row) => row.title,
	// A member often looks a perk up by its partner rather than its title.
	keywords: (row) => [row.partner],
	detail: (row) => row.partner,
	ability: { action: "view", subject: "Perks" },
	peek: lazyPeek(() =>
		import("./PerkPeek.tsx").then((module) => module.PerkPeek)
	),
	prefetch: (row, canPerform) => {
		if (canPerform("manage", "Perks")) prefetchPerkSheet(row._id);
	},
};

const REQUEST_KEY = "request";

/** The args of the request read while it is off: never sent. */
const NO_REQUEST = "" as Id<"perkRequests">;

/**
 * `useRows` for the request descriptor: the one request the peek names,
 * read on its own, never the board's whole list. It keeps the last request
 * asked for once the peek closes or moves to another kind, so the sheet
 * closes with its row instead of an empty one. Empty while no request was
 * asked for (the palette then lists none), `undefined` while it loads, and
 * empty once it is gone or the id is not a request's (the server answers
 * null), which closes the peek as a dead link. Called inside a component.
 */
function useRequestRows(): Accessor<PerkRequestRow[] | undefined> {
	const [params] = useSearchParams();
	const [requestId, setRequestId] = createSignal<Id<"perkRequests">>();
	createComputed(() => {
		const wanted = parsePeek(params[PEEK_PARAM]);
		// A slug that is not an id is a dead link: it is never sent to the server.
		if (wanted?.kind === REQUEST_KEY)
			setRequestId(
				isRecordId(wanted.slug)
					? (wanted.slug as Id<"perkRequests">)
					: undefined
			);
	});
	const request = useQuery(
		perkRequestQuery.query,
		() => perkRequestQuery.args(requestId() ?? NO_REQUEST),
		() => ({
			enabled: requestId() !== undefined,
			// Another request's row while this one loads would read as a
			// dead link and close the peek.
			keepPreviousData: false,
		})
	);
	const rows = createMemo(() => {
		if (requestId() === undefined) return [];
		const row = request.data();
		if (row === undefined) return;
		return row === null ? [] : [row];
	});
	return rows;
}

/** Perk request entity descriptor: the board's. Its link
 *  (`?tab=requests&request=<id>`) opens the Requests tab's own sheet; from
 *  any other page, and from a perk's Requests section, it opens as a peek. */
export const requestEntity: EntityDescriptor<PerkRequestRow> = {
	key: REQUEST_KEY,
	route: "/perks",
	param: "request",
	tab: "requests",
	group: "Perk requests",
	icon: ICONS.perks,
	useRows: useRequestRows,
	label: (row) => row.requesterName,
	keywords: (row) => [row.perkTitle, row.partner],
	detail: (row) => row.perkTitle,
	ability: { action: "manage", subject: "Perks" },
	peek: lazyPeek(() =>
		import("./requests/RequestPeek.tsx").then(
			(module) => module.RequestPeek
		)
	),
	prefetch: (row) => {
		prefetchRequestSheet(row._id);
	},
};

/** The CLI approval cards for this module's held commands (perks and perk requests), loaded on demand. */
export const loadPerksCliCards = cliCardsFrom(
	() =>
		import("./cli/perkCliCards.tsx").then(
			(module) => module.PERK_CLI_CARDS
		),
	() =>
		import("./requests/cli/perkRequestCliCards.tsx").then(
			(module) => module.PERK_REQUEST_CLI_CARDS
		)
);
