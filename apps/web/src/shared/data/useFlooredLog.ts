import { useConvexClient } from "convex-solidjs";
import type { FunctionReference } from "convex/server";
import { err } from "neverthrow";
import {
	type Accessor,
	createEffect,
	createMemo,
	createRoot,
	createSignal,
	on,
	onCleanup,
	untrack,
} from "solid-js";

import { call } from "../../lib/call.ts";
import type { EntityRow } from "../types.ts";

import {
	createPager,
	mergeRows,
	type OlderPageQuery,
	type PagerState,
	type RequestSource,
} from "./cursorPager.ts";
import { useQuery } from "./useQuery.ts";

type Floor = { since: number | null };

export type FlooredLogQueries<
	Row,
	Args extends Record<string, unknown> = Record<string, never>,
> = {
	/** The timestamp the live head starts at, or null when one page holds
	 *  everything. */
	firstPageFloor: FunctionReference<"query", "public", Args, Floor>;
	/** Rows at or above the floor (all of them when null), newest first. */
	listSince: FunctionReference<"query", "public", Args & Floor, Row[]>;
	/** One page of rows below the floor, newest first. */
	listBefore: OlderPageQuery<Row, Args>;
};

export type FlooredLog<Row> = {
	/** The live head, then the older pages, newest first; undefined until the
	 *  head has loaded. */
	rows: Accessor<Row[] | undefined>;
	failed: Accessor<boolean>;
	canLoadMore: Accessor<boolean>;
	loadingMore: Accessor<boolean>;
	loadMoreFailed: Accessor<boolean>;
	loadMore: () => Promise<void>;
};

type ConvexClient = ReturnType<typeof useConvexClient>;

/** A call, not a read of a flag: TypeScript would otherwise keep the `false`
 * it narrowed to before an `await` across it. */
function useDisposedCheck(): () => boolean {
	let hasBeenDisposed = false;
	onCleanup(() => {
		hasBeenDisposed = true;
	});
	return () => hasBeenDisposed;
}

type FloorEntry = { key: string; floor: Floor };

/** Reads the floor once `start` first turns true, and again whenever the args
 * change; a failed read is tried again the next time `start` turns true. A
 * floor read for older args is never served. */
function useFloor<Row, Args extends Record<string, unknown>>(options: {
	client: ConvexClient;
	query: FlooredLogQueries<Row, Args>["firstPageFloor"];
	args: Accessor<Args>;
	argsKey: Accessor<string>;
	start: Accessor<boolean>;
	isDisposed: () => boolean;
}): {
	floor: Accessor<Floor | undefined>;
	floorFailed: Accessor<boolean>;
	clearFailure: () => void;
} {
	const [entry, setEntry] = createSignal<FloorEntry>();
	const [floorFailed, setFloorFailed] = createSignal(false);
	const floor = createMemo(() => {
		const current = entry();
		return current?.key === options.argsKey() ? current.floor : undefined;
	});
	let requestedKey: string | undefined;

	createEffect(() => {
		const key = options.argsKey();
		if (!options.start() || requestedKey === key) return;
		requestedKey = key;
		setFloorFailed(false);
		if (!options.client) {
			setFloorFailed(true);
			return;
		}
		const args = untrack(options.args);
		options.client
			.query(options.query, args)
			.then((result) => {
				if (options.isDisposed() || options.argsKey() !== key) return;
				setEntry({ key, floor: result });
			})
			.catch(() => {
				if (options.isDisposed() || options.argsKey() !== key) return;
				requestedKey = undefined;
				setFloorFailed(true);
			});
	});

	return {
		floor,
		floorFailed,
		clearFailure: () => setFloorFailed(false),
	};
}

/**
 * The live head: one query per args key and floor epoch, each in its own
 * root. A new key starts from a fresh resource whose data is undefined until
 * that key's own result arrives (a cached result arrives at once), so nothing
 * from the old args or floor shows through, even with keepPreviousData.
 */
function useHead<Row, Args extends Record<string, unknown>>(options: {
	listSince: FlooredLogQueries<Row, Args>["listSince"];
	readArgs: Accessor<Args>;
	since: () => number | null | undefined;
	enabled: () => boolean;
	keys: () => readonly unknown[];
}): Accessor<{ data: () => Row[] | undefined; error: () => unknown }> {
	let disposeHead: (() => void) | undefined;
	onCleanup(() => disposeHead?.());
	return createMemo(
		on(options.keys, () => {
			disposeHead?.();
			// A root made here is not in the owner's tree, so it is disposed by
			// hand: on the next key, and on cleanup of the owner (above).
			return createRoot((dispose) => {
				disposeHead = dispose;
				return useQuery(
					options.listSince,
					() => ({
						...options.readArgs(),
						since: options.since() ?? null,
					}),
					() => ({ enabled: options.enabled() })
				);
			});
		})
	);
}

/**
 * Asks for a fresh floor when a full head may have cut rows. The floor a full
 * head last re-read from is remembered: a re-read that gives the same floor
 * gives the same head, so it stops there. Reset for new args.
 */
function useCutHeadRefloor(options: {
	headData: () => readonly unknown[] | undefined;
	since: () => number | null | undefined;
	headMax: number | undefined;
	argsKey: Accessor<string>;
	onRefloor: () => void;
}): void {
	let trippedSince: number | null | undefined;
	createEffect(
		on(
			options.argsKey,
			() => {
				trippedSince = undefined;
			},
			{ defer: true }
		)
	);
	createEffect(() => {
		const data = options.headData();
		const current = options.since();
		const max = options.headMax;
		if (
			max === undefined ||
			data === undefined ||
			current === undefined ||
			data.length < max ||
			current === trippedSince
		)
			return;
		trippedSince = current;
		options.onRefloor();
	});
}

/**
 * A newest-first log paged around a fixed floor: the floor is read once,
 * when `start` first turns true; rows at or above it are a live query; older
 * pages load on request, once each, and never update. A failed floor read is
 * tried again the next time `start` turns true. A load asked for before the
 * floor arrives runs once it does. `args` filter every query; when they
 * change, the floor is read again and the older pages are dropped.
 *
 * `headMax` caps the live head. The head is a single query, so it cannot
 * page; when it returns `headMax` rows, rows may have been cut. The floor is
 * then read again and the older pages start over, so the cut rows come back
 * through them. Rules:
 *  - `headMax` must exceed `pageSize`, or a re-read head is always full.
 *    Pinned by a test on LOG_HEAD_MAX and LOG_PAGE_SIZE.
 *  - A re-read that returns the same floor stops the re-reading. A head that
 *    is still full then shows `headMax` rows and the rest stay unreachable.
 *  - Accepted: a run of more than `headMax` rows sharing one `at` is never
 *    fully reachable, and a re-read puts the reader back at the newest page,
 *    so scroll position is lost.
 */
type FlooredLogOptions<
	Row,
	Args extends Record<string, unknown> = Record<string, never>,
> = {
	queries: FlooredLogQueries<Row, Args>;
	pageSize: number;
	start: Accessor<boolean>;
	args?: Accessor<Args>;
	headMax?: number;
};

/** How a load asked now can run: `pending` until the floor is read, `ready`
 *  once it is and there is a client, `unavailable` when no client or floor. */
function sourceFor(
	before: number | null | undefined,
	hasClient: boolean
): RequestSource {
	if (before === undefined) return "pending";
	return hasClient && before !== null ? "ready" : "unavailable";
}

/**
 * The older pages of a floored log: one page per load, below the floor. A load
 * asked for before the floor arrives is `deferred` and runs once it does.
 * Returns the pager's state, a `reset` that drops every older page in flight,
 * and `loadMore`.
 */
function useOlderLoads<
	Row extends EntityRow,
	Args extends Record<string, unknown>,
>(options: {
	client: ConvexClient;
	query: OlderPageQuery<Row, Args>;
	args: Accessor<Args>;
	since: Accessor<number | null | undefined>;
	pageSize: number;
	isDisposed: () => boolean;
}): {
	state: Accessor<PagerState<Row>>;
	reset: () => void;
	loadMore: () => Promise<void>;
} {
	const pager = createPager<Row>({
		awaitsFirst: false,
		isDisposed: options.isDisposed,
		load: async (cursor) => {
			const before = untrack(options.since);
			if (!options.client || typeof before !== "number")
				return err({
					code: "Unknown",
					message: "No floor to read below.",
				});
			const args = untrack(options.args);
			return call(
				options.client.query(options.query, {
					...args,
					before,
					paginationOpts: { numItems: options.pageSize, cursor },
				}),
				"Could not load older entries."
			);
		},
	});
	async function loadMore(): Promise<void> {
		if (options.isDisposed()) return;
		const source = sourceFor(options.since(), Boolean(options.client));
		await pager.send({ type: "request", source });
	}
	createEffect(() => {
		if (options.since() === undefined || !pager.state().deferred) return;
		void loadMore();
	});
	return {
		state: pager.state,
		reset: () => {
			void pager.send({ type: "reset" });
		},
		loadMore,
	};
}

export function useFlooredLog<
	Row extends EntityRow,
	Args extends Record<string, unknown> = Record<string, never>,
>(options: FlooredLogOptions<Row, Args>): FlooredLog<Row> {
	const client = useConvexClient();
	const isDisposed = useDisposedCheck();
	const readArgs: Accessor<Args> = options.args ?? (() => ({}) as Args);
	const argsKey = createMemo(() => JSON.stringify(readArgs()));
	// Bumped to read the floor again for the same args (see `headMax`).
	const [floorEpoch, setFloorEpoch] = createSignal(0);
	const { floor, floorFailed, clearFailure } = useFloor({
		client,
		query: options.queries.firstPageFloor,
		args: readArgs,
		argsKey: () => `${argsKey()}#${floorEpoch()}`,
		start: options.start,
		isDisposed,
	});
	function since(): number | null | undefined {
		return floor()?.since;
	}
	const older = useOlderLoads({
		client,
		query: options.queries.listBefore,
		args: readArgs,
		since,
		pageSize: options.pageSize,
		isDisposed,
	});
	const resetOlder = older.reset;

	const head = useHead({
		listSince: options.queries.listSince,
		readArgs,
		since,
		enabled: () => floor() !== undefined,
		keys: () => [argsKey(), floorEpoch()],
	});

	createEffect(
		on(
			argsKey,
			() => {
				resetOlder();
				clearFailure();
			},
			{ defer: true }
		)
	);

	useCutHeadRefloor({
		headData: () => head().data(),
		since,
		headMax: options.headMax,
		argsKey,
		onRefloor: () => {
			resetOlder();
			setFloorEpoch((epoch) => epoch + 1);
		},
	});

	const rows = createMemo<Row[] | undefined>(() => {
		const data = head().data();
		if (floor() === undefined || data === undefined) return;
		return mergeRows(data, older.state().rows);
	});

	function failed(): boolean {
		return floorFailed() || head().error() !== undefined;
	}

	function canLoadMore(): boolean {
		return typeof since() === "number" && older.state().status !== "done";
	}

	return {
		rows,
		failed,
		canLoadMore,
		loadingMore: () => older.state().status === "loading",
		loadMoreFailed: () => older.state().status === "moreFailed",
		loadMore: older.loadMore,
	};
}
