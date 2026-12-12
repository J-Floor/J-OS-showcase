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

type Step<Row> = { state: PagerState<Row>; fetch?: Fetch };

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

function requestOf<Row>(
	state: PagerState<Row>,
	source: RequestSource
): Step<Row> {
	if (source === "pending") return { state: { ...state, deferred: true } };
	const cleared: PagerState<Row> = { ...state, deferred: false };
	const canAsk = state.status === "idle" || state.status === "moreFailed";
	if (!canAsk) return { state: cleared };
	if (source === "unavailable") {
		// No client: a search that has nothing yet fails; rows already shown stay.
		return {
			state: state.landed
				? cleared
				: { ...cleared, status: "firstFailed" },
		};
	}
	return {
		state: { ...cleared, status: "loading" },
		fetch: { generation: state.generation, cursor: state.cursor },
	};
}

function retryOf<Row>(state: PagerState<Row>): Step<Row> {
	if (state.status === "firstFailed") {
		const generation = state.generation + 1;
		return {
			state: { ...state, status: "loading", generation, cursor: null },
			fetch: { generation, cursor: null },
		};
	}
	if (state.status === "moreFailed") {
		return {
			state: { ...state, status: "loading" },
			fetch: { generation: state.generation, cursor: state.cursor },
		};
	}
	return { state };
}

/** Whether an answer belongs to the request in flight: same generation, and a
 *  request really is in flight. Anything else is stale and changes nothing. */
function answers<Row>(state: PagerState<Row>, generation: number): boolean {
	return generation === state.generation && state.status === "loading";
}

function landedOf<Row extends EntityRow>(
	state: PagerState<Row>,
	event: Extract<PagerEvent<Row>, { type: "landed" }>
): Step<Row> {
	if (!answers(state, event.generation)) return { state };
	return {
		state: {
			...state,
			rows: mergeRows(state.rows, event.page.page),
			landed: true,
			cursor: event.page.continueCursor,
			status: event.page.isDone ? "done" : "idle",
		},
	};
}

function failedOf<Row>(
	state: PagerState<Row>,
	event: Extract<PagerEvent<Row>, { type: "failed" }>
): Step<Row> {
	if (!answers(state, event.generation)) return { state };
	return {
		state: {
			...state,
			status: state.landed ? "moreFailed" : "firstFailed",
		},
	};
}

/** The pure transition: every event, from every status, in one place. */
export function step<Row extends EntityRow>(
	state: PagerState<Row>,
	event: PagerEvent<Row>
): Step<Row> {
	switch (event.type) {
		case "reset":
			return {
				state: startPagerState(state.awaitsFirst, state.generation + 1),
			};
		case "request":
			return requestOf(state, event.source);
		case "retry":
			return retryOf(state);
		case "landed":
			return landedOf(state, event);
		case "failed":
			return failedOf(state, event);
	}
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
