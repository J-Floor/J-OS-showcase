import { effectMachine, type NoContext, type Step } from "@j-os/machine";
import type {
	FunctionReference,
	PaginationOptions,
	PaginationResult,
} from "convex/server";
import type { Result } from "neverthrow";
import { type Accessor, createSignal, untrack } from "solid-js";

import type { EntityRow } from "../types.ts";

/** One page of a cursor-paged list: its rows, and where the next one starts. */
export type Page<Row> = {
	page: Row[];
	continueCursor: string | null;
	isDone: boolean;
};

/** One page of a floored log's rows below `before`, newest first. */
export type OlderPageQuery<Row, Args> = FunctionReference<
	"query",
	"public",
	Args & { before: number; paginationOpts: PaginationOptions },
	PaginationResult<Row>
>;

/** Rows in both lists show once; the first occurrence wins, order is kept. */
export function mergeRows<Row extends EntityRow>(
	head: Row[],
	older: Row[]
): Row[] {
	const seen = new Set<string>();
	const merged: Row[] = [];
	for (const row of [...head, ...older]) {
		if (seen.has(row._id)) continue;
		seen.add(row._id);
		merged.push(row);
	}
	return merged;
}

/**
 * Where a pager is. `idle` can ask for the next page; `loading` has one in
 * flight; `firstFailed` is a search whose first page never came; `moreFailed`
 * is a page after the rows already shown that failed; `done` has no pages left.
 */
export type PagerStatus =
	| "idle"
	| "loading"
	| "firstFailed"
	| "moreFailed"
	| "done";

export type PagerState<Row> = {
	readonly status: PagerStatus;
	/** Bumped by every reset and retry-from-the-start; a page answers only its own. */
	readonly generation: number;
	/** True for a search: its first page has not landed, so there are no rows yet. */
	readonly awaitsFirst: boolean;
	/** True once a page (or the floored head) is in, so rows are defined. */
	readonly landed: boolean;
	readonly rows: Row[];
	readonly cursor: string | null;
	/** A load asked before the floor arrived; it runs once the floor does. */
	readonly deferred: boolean;
};

/** Whether a request can run now: `ready` fetches, `pending` waits for the
 *  floor, `unavailable` has no client or no floor and so cannot run. */
export type RequestSource = "ready" | "pending" | "unavailable";

export type PagerEvent<Row> =
	| { type: "reset" }
	| { type: "request"; source: RequestSource }
	| { type: "retry" }
	| { type: "landed"; generation: number; page: Page<Row> }
	| { type: "failed"; generation: number };

/** The page the caller must now fetch, from this cursor, for this generation. */
type Fetch = { generation: number; cursor: string | null };

type PagerStep<Row> = { state: PagerState<Row>; fetch?: Fetch };

export function startPagerState<Row>(
	isAwaitingFirst: boolean,
	generation: number
): PagerState<Row> {
	return {
		status: "idle",
		generation,
		awaitsFirst: isAwaitingFirst,
		landed: !isAwaitingFirst,
		rows: [],
		cursor: null,
		deferred: false,
	};
}

/** What a rule returns: at most one page to fetch. */
type PagerOut<Row> = Step<PagerState<Row>, Fetch>;

/** Pending: the request waits for the floor, whatever the status. */
function deferRequest<Row>(state: PagerState<Row>): PagerOut<Row> {
	return { state: { ...state, deferred: true }, effects: [] };
}

/** A request while idle or after a failed page: it asks, or fails a search
 *  that has nothing yet when there is no client. */
function askForPage<Row>(
	state: PagerState<Row>,
	event: Extract<PagerEvent<Row>, { type: "request" }>
): PagerOut<Row> {
	if (event.source === "pending") return deferRequest(state);
	const cleared: PagerState<Row> = { ...state, deferred: false };
	if (event.source === "unavailable") {
		// No client: a search that has nothing yet fails; rows already shown stay.
		return {
			state: state.landed
				? cleared
				: { ...cleared, status: "firstFailed" },
			effects: [],
		};
	}
	return {
		state: { ...cleared, status: "loading" },
		effects: [{ generation: state.generation, cursor: state.cursor }],
	};
}

/** A request while a page is in flight or a search has failed or ended: it
 *  waits for the floor, or clears a deferred load. */
function clearRequest<Row>(
	state: PagerState<Row>,
	event: Extract<PagerEvent<Row>, { type: "request" }>
): PagerOut<Row> {
	if (event.source === "pending") return deferRequest(state);
	return { state: { ...state, deferred: false }, effects: [] };
}

function retryFromStart<Row>(state: PagerState<Row>): PagerOut<Row> {
	const generation = state.generation + 1;
	return {
		state: { ...state, status: "loading", generation, cursor: null },
		effects: [{ generation, cursor: null }],
	};
}

function retryFromCursor<Row>(state: PagerState<Row>): PagerOut<Row> {
	return {
		state: { ...state, status: "loading" },
		effects: [{ generation: state.generation, cursor: state.cursor }],
	};
}

function resetPager<Row>(state: PagerState<Row>): PagerOut<Row> {
	return {
		state: startPagerState(state.awaitsFirst, state.generation + 1),
		effects: [],
	};
}

/** A page answers only its own request. That one is in flight is the `loading`
 *  row's doing; here the generation has to match. Anything else is stale and
 *  changes nothing. */
function landedOf<Row extends EntityRow>(
	state: PagerState<Row>,
	event: Extract<PagerEvent<Row>, { type: "landed" }>
): PagerOut<Row> {
	if (event.generation !== state.generation) return { state, effects: [] };
	return {
		state: {
			...state,
			rows: mergeRows(state.rows, event.page.page),
			landed: true,
			cursor: event.page.continueCursor,
			status: event.page.isDone ? "done" : "idle",
		},
		effects: [],
	};
}

function failedOf<Row>(
	state: PagerState<Row>,
	event: Extract<PagerEvent<Row>, { type: "failed" }>
): PagerOut<Row> {
	if (event.generation !== state.generation) return { state, effects: [] };
	return {
		state: {
			...state,
			status: state.landed ? "moreFailed" : "firstFailed",
		},
		effects: [],
	};
}

/** The pager's machine. A status's group carries the rows every member shares;
 *  a member overrides only the events that differ. */
function pagerMachine<Row extends EntityRow>() {
	return effectMachine<
		PagerState<Row>,
		PagerEvent<Row>,
		NoContext,
		Fetch,
		"status"
	>({ name: "pager", tag: "status" })
		.groups({
			asking: ["idle", "moreFailed"],
			notAsking: ["loading", "firstFailed", "done"],
		})
		.on({
			asking: {
				reset: resetPager,
				request: askForPage,
				retry: "ignore",
				landed: "ignore",
				failed: "ignore",
			},
			moreFailed: { retry: retryFromCursor },
			notAsking: {
				reset: resetPager,
				request: clearRequest,
				retry: "ignore",
				landed: "ignore",
				failed: "ignore",
			},
			firstFailed: { retry: retryFromStart },
			loading: { landed: landedOf, failed: failedOf },
		});
}

/** The pure transition: every event, from every status, in one place. */
export function step<Row extends EntityRow>(
	state: PagerState<Row>,
	event: PagerEvent<Row>
): PagerStep<Row> {
	const next = pagerMachine<Row>().transition(state, event);
	const fetch = next.effects.at(0);
	return fetch === undefined
		? { state: next.state }
		: { state: next.state, fetch };
}

type Pager<Row> = {
	state: Accessor<PagerState<Row>>;
	/** Applies one event; a page fetch it starts runs to its outcome before this resolves. */
	send: (event: PagerEvent<Row>) => Promise<void>;
};

/**
 * A cursor pager for a Solid component: the pure `step` over one signal, and
 * the Convex page request it asks for. `load` reads the page from the cursor it
 * is given; its outcome comes back as a `landed` or `failed` event. A page that
 * lands after `isDisposed` turns true is dropped.
 */
export function createPager<Row extends EntityRow>(options: {
	awaitsFirst: boolean;
	load: (cursor: string | null) => PromiseLike<Result<Page<Row>, unknown>>;
	isDisposed?: () => boolean;
}): Pager<Row> {
	const [state, setState] = createSignal<PagerState<Row>>(
		startPagerState(options.awaitsFirst, 0)
	);
	async function send(event: PagerEvent<Row>): Promise<void> {
		const next = step(untrack(state), event);
		setState(() => next.state);
		const fetch = next.fetch;
		if (fetch === undefined) return;
		const result = await options.load(fetch.cursor);
		if (options.isDisposed?.()) return;
		await send(
			result.isOk()
				? {
						type: "landed",
						generation: fetch.generation,
						page: result.value,
					}
				: { type: "failed", generation: fetch.generation }
		);
	}
	return { state, send };
}
