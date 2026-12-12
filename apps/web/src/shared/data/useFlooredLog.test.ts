// @vitest-environment happy-dom
import { waitFor } from "@solidjs/testing-library";
import {
	createEffect,
	createRoot,
	createSignal,
	onCleanup,
	type Accessor,
} from "solid-js";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	vi,
	type Mock,
} from "vitest";

type Row = { _id: string; at: number };
type Args = Record<string, string>;

type State = {
	floor: { since: number | null };
	floorFailures: number;
	floorCalls: number;
	floorGate: Promise<void> | undefined;
	spaceGates: Partial<Record<string, Promise<void>>>;
	spaceFloors: Partial<Record<string, { since: number | null }>>;
	headError: Error | undefined;
	listBefore: Mock<(args: unknown) => Promise<unknown>>;
	headArgs: unknown[];
	/** Floors returned in order before `floor` takes over. */
	floorQueue: { since: number | null }[];
	/** Keep the last head data while a new key has none (keepPreviousData). */
	keepPrevious: boolean;
	/** Cleanups run by mocked head queries: one per disposed head root. */
	headDisposals: number;
};

const state = vi.hoisted((): State => ({
	floor: { since: 100 },
	floorFailures: 0,
	floorCalls: 0,
	floorGate: undefined,
	spaceGates: {},
	spaceFloors: {},
	headError: undefined,
	listBefore: vi.fn(),
	headArgs: [],
	floorQueue: [],
	keepPrevious: false,
	headDisposals: 0,
}));

// Head results keyed by the exact args the query was called with, as Convex
// caches them: one object per key, returned again on a return to that key.
const [heads, setHeads] = createSignal<Partial<Record<string, Row[]>>>({});

function setHead(
	rows: Row[],
	args: Record<string, unknown> = {},
	since: number | null = state.floor.since
): void {
	const key = JSON.stringify({ ...args, since });
	setHeads((prev) => ({ ...prev, [key]: rows }));
}

vi.mock("convex-solidjs", () => ({
	useQuery: (
		_reference: unknown,
		args: () => unknown,
		options: () => { enabled: boolean }
	) => {
		onCleanup(() => {
			state.headDisposals++;
		});
		let last: Row[] | undefined;
		return {
			data: () => {
				if (!options().enabled) return;
				const current = args() as Record<string, unknown>;
				state.headArgs.push(current);
				const fresh = heads()[JSON.stringify(current)];
				if (fresh !== undefined) last = fresh;
				return state.keepPrevious ? (fresh ?? last) : fresh;
			},
			error: () => state.headError,
		};
	},
	useConvexClient: () => ({
		query: (reference: string, args: unknown) => {
			if (reference === "firstPageFloor") {
				state.floorCalls++;
				const isFail = state.floorFailures > 0;
				if (isFail) state.floorFailures--;
				const space = (args as { space?: string }).space ?? "";
				const queued = state.floorQueue.shift();
				const gate =
					state.spaceGates[space] ??
					state.floorGate ??
					Promise.resolve();
				return gate.then(() => {
					if (isFail) throw new Error("boom");
					return state.spaceFloors[space] ?? queued ?? state.floor;
				});
			}
			return state.listBefore(args);
		},
	}),
}));

import {
	useFlooredLog,
	type FlooredLog,
	type FlooredLogQueries,
} from "./useFlooredLog.ts";

const PAGE_SIZE = 2;
const QUERIES = {
	firstPageFloor: "firstPageFloor",
	listSince: "listSince",
	listBefore: "listBefore",
} as unknown as FlooredLogQueries<Row, Args>;

function row(id: string, at = 0): Row {
	return { _id: id, at };
}

function page(rows: Row[], continueCursor: string, isDone: boolean) {
	return { page: rows, continueCursor, isDone };
}

let dispose: (() => void) | undefined;

function mount(
	options: {
		start?: () => boolean;
		args?: Accessor<Args>;
		watch?: (log: FlooredLog<Row>) => void;
	} = {}
): FlooredLog<Row> {
	const shouldStart = options.start ?? (() => true);
	return createRoot((disposeRoot) => {
		dispose = disposeRoot;
		const log = useFlooredLog<Row, Args>({
			queries: QUERIES,
			pageSize: PAGE_SIZE,
			start: shouldStart,
			args: options.args ?? (() => ({})),
		});
		const { watch } = options;
		if (watch)
			createEffect(() => {
				watch(log);
			});
		return log;
	});
}

beforeEach(() => {
	state.floor = { since: 100 };
	state.floorFailures = 0;
	state.floorCalls = 0;
	state.floorGate = undefined;
	state.spaceGates = {};
	state.spaceFloors = {};
	state.headError = undefined;
	state.listBefore = vi.fn();
	state.headArgs = [];
	setHeads({});
	state.floorQueue = [];
	state.keepPrevious = false;
});

afterEach(() => {
	dispose?.();
	dispose = undefined;
});

describe("useFlooredLog", () => {
	it("reads the floor only once start turns true, then serves the head from it", async () => {
		const [start, setStart] = createSignal(false);
		setHead([row("a")]);
		const log = mount({ start });
		await Promise.resolve();
		expect(state.floorCalls).toBe(0);
		expect(log.rows()).toBeUndefined();

		setStart(true);
		await waitFor(() => {
			expect(log.rows()?.map((entry) => entry._id)).toEqual(["a"]);
		});
		expect(state.headArgs.at(-1)).toEqual({ since: 100 });
		expect(log.canLoadMore()).toBe(true);
	});

	it("loads older pages from the cursor, once each, dedupes the overlap and stops when done", async () => {
		setHead([row("a"), row("b")]);
		state.listBefore
			.mockResolvedValueOnce(page([row("b"), row("c")], "c1", false))
			.mockResolvedValueOnce(page([row("d")], "c2", true));
		const log = mount();
		await waitFor(() => {
			expect(log.canLoadMore()).toBe(true);
		});

		await log.loadMore();
		expect(log.rows()?.map((entry) => entry._id)).toEqual(["a", "b", "c"]);
		await log.loadMore();
		expect(log.rows()?.map((entry) => entry._id)).toEqual([
			"a",
			"b",
			"c",
			"d",
		]);
		expect(state.listBefore).toHaveBeenNthCalledWith(1, {
			before: 100,
			paginationOpts: { numItems: PAGE_SIZE, cursor: null },
		});
		expect(state.listBefore).toHaveBeenNthCalledWith(2, {
			before: 100,
			paginationOpts: { numItems: PAGE_SIZE, cursor: "c1" },
		});
		expect(log.canLoadMore()).toBe(false);
		await log.loadMore();
		expect(state.listBefore).toHaveBeenCalledTimes(2);
	});

	it("a null floor means the head is everything", async () => {
		state.floor = { since: null };
		setHead([row("a")]);
		const log = mount();
		await waitFor(() => {
			expect(log.rows()).toHaveLength(1);
		});
		expect(log.canLoadMore()).toBe(false);
		await log.loadMore();
		expect(state.listBefore).not.toHaveBeenCalled();
	});

	it("a load asked for before the floor arrives runs once it does", async () => {
		const gate: { open?: () => void } = {};
		state.floorGate = new Promise<void>((resolve) => {
			gate.open = resolve;
		});
		setHead([row("a")]);
		state.listBefore.mockResolvedValue(page([row("o")], "c1", true));
		const log = mount();
		await log.loadMore();
		expect(state.listBefore).not.toHaveBeenCalled();

		gate.open?.();
		await waitFor(() => {
			expect(log.rows()?.map((entry) => entry._id)).toEqual(["a", "o"]);
		});
		expect(state.listBefore).toHaveBeenCalledTimes(1);
	});

	it("a failed floor reports failure and the next start retries it", async () => {
		state.floorFailures = 1;
		const [start, setStart] = createSignal(true);
		setHead([row("a")]);
		const log = mount({ start });
		await waitFor(() => {
			expect(log.failed()).toBe(true);
		});
		expect(log.rows()).toBeUndefined();

		setStart(false);
		setStart(true);
		await waitFor(() => {
			expect(log.rows()?.map((entry) => entry._id)).toEqual(["a"]);
		});
		expect(log.failed()).toBe(false);
		expect(state.floorCalls).toBe(2);
	});

	it("a failed head query reports failure", async () => {
		state.headError = new Error("boom");
		const log = mount();
		await waitFor(() => {
			expect(log.failed()).toBe(true);
		});
	});

	it("a failed older page says so, and the next load retries from the same cursor", async () => {
		setHead([row("a")]);
		state.listBefore
			.mockRejectedValueOnce(new Error("boom"))
			.mockResolvedValueOnce(page([row("o")], "c1", true));
		const log = mount();
		await waitFor(() => {
			expect(log.canLoadMore()).toBe(true);
		});

		await log.loadMore();
		expect(log.loadMoreFailed()).toBe(true);
		expect(log.loadingMore()).toBe(false);
		await log.loadMore();
		expect(log.loadMoreFailed()).toBe(false);
		expect(log.rows()?.map((entry) => entry._id)).toEqual(["a", "o"]);
		expect(state.listBefore).toHaveBeenLastCalledWith({
			before: 100,
			paginationOpts: { numItems: PAGE_SIZE, cursor: null },
		});
	});

	it("loads one page at a time while a load is pending", async () => {
		setHead([row("a")]);
		const gate: { release?: (value: unknown) => void } = {};
		state.listBefore.mockReturnValue(
			new Promise((resolve) => {
				gate.release = resolve;
			})
		);
		const log = mount();
		await waitFor(() => {
			expect(log.canLoadMore()).toBe(true);
		});

		const first = log.loadMore();
		void log.loadMore();
		expect(log.loadingMore()).toBe(true);
		expect(state.listBefore).toHaveBeenCalledTimes(1);
		gate.release?.(page([], "c1", true));
		await first;
		expect(log.loadingMore()).toBe(false);
	});

	it("lands a page's outcome in the same update as loading going false", async () => {
		setHead([row("a")]);
		state.listBefore
			.mockRejectedValueOnce(new Error("boom"))
			.mockResolvedValueOnce(page([row("o")], "c1", true));
		const idle: { loadMoreFailed: boolean; canLoadMore: boolean }[] = [];
		const log = mount({
			watch: (watched) => {
				if (!watched.loadingMore())
					idle.push({
						loadMoreFailed: watched.loadMoreFailed(),
						canLoadMore: watched.canLoadMore(),
					});
			},
		});
		await waitFor(() => {
			expect(log.canLoadMore()).toBe(true);
		});

		idle.length = 0;
		const failing = log.loadMore();
		expect(log.loadingMore()).toBe(true);
		await failing;
		expect(log.loadMoreFailed()).toBe(true);
		expect(idle.some((seen) => !seen.loadMoreFailed)).toBe(false);

		idle.length = 0;
		await log.loadMore();
		expect(log.canLoadMore()).toBe(false);
		expect(idle.some((seen) => seen.canLoadMore)).toBe(false);
	});

	it("changing args resets rows to the new head and calls listBefore with the new args", async () => {
		const [args, setArgs] = createSignal<Args>({ space: "s1" });
		setHead([row("a")], { space: "s1" });
		state.listBefore.mockResolvedValueOnce(page([row("o1")], "c1", true));
		const log = mount({ args });
		await waitFor(() => {
			expect(log.canLoadMore()).toBe(true);
		});
		await log.loadMore();
		expect(log.rows()?.map((entry) => entry._id)).toEqual(["a", "o1"]);
		expect(log.canLoadMore()).toBe(false);

		setArgs({ space: "s2" });
		expect(log.rows()).toBeUndefined();
		await waitFor(() => {
			expect(state.headArgs.at(-1)).toEqual({ space: "s2", since: 100 });
		});
		expect(log.rows()).toBeUndefined();

		setHead([row("b")], { space: "s2" });
		state.listBefore.mockResolvedValueOnce(page([row("p")], "c9", true));
		await waitFor(() => {
			expect(log.rows()?.map((entry) => entry._id)).toEqual(["b"]);
		});
		expect(state.floorCalls).toBe(2);
		expect(log.canLoadMore()).toBe(true);

		await log.loadMore();
		expect(state.listBefore).toHaveBeenLastCalledWith({
			space: "s2",
			before: 100,
			paginationOpts: { numItems: PAGE_SIZE, cursor: null },
		});
		expect(log.rows()?.map((entry) => entry._id)).toEqual(["b", "p"]);
	});

	it("toggling back to args whose head is cached shows that head before the other args deliver", async () => {
		const [args, setArgs] = createSignal<Args>({ space: "s1" });
		setHead([row("a")], { space: "s1" });
		const log = mount({ args });
		await waitFor(() => {
			expect(log.rows()?.map((entry) => entry._id)).toEqual(["a"]);
		});

		setArgs({ space: "s2" });
		await waitFor(() => {
			expect(state.headArgs.at(-1)).toEqual({ space: "s2", since: 100 });
		});
		expect(log.rows()).toBeUndefined();

		setArgs({ space: "s1" });
		await waitFor(() => {
			expect(log.rows()?.map((entry) => entry._id)).toEqual(["a"]);
		});
		expect(state.headArgs.at(-1)).toEqual({ space: "s1", since: 100 });
	});

	it("an older page in flight when the args change never lands in the new list", async () => {
		const [args, setArgs] = createSignal<Args>({ space: "s1" });
		setHead([row("a")]);
		const gate: { release?: (value: unknown) => void } = {};
		state.listBefore.mockReturnValueOnce(
			new Promise((resolve) => {
				gate.release = resolve;
			})
		);
		const log = mount({ args });
		await waitFor(() => {
			expect(log.canLoadMore()).toBe(true);
		});
		const pending = log.loadMore();
		expect(log.loadingMore()).toBe(true);

		setArgs({ space: "s2" });
		setHead([row("b")], { space: "s2" });
		await waitFor(() => {
			expect(log.rows()?.map((entry) => entry._id)).toEqual(["b"]);
		});
		expect(log.loadingMore()).toBe(false);

		gate.release?.(page([row("old")], "c1", true));
		await pending;
		expect(log.rows()?.map((entry) => entry._id)).toEqual(["b"]);
		expect(log.loadingMore()).toBe(false);
		expect(log.canLoadMore()).toBe(true);
	});

	it("a floor in flight for the old args is ignored once the args change", async () => {
		const [args, setArgs] = createSignal<Args>({ space: "s1" });
		const gate: { open?: () => void } = {};
		state.spaceGates.s1 = new Promise<void>((resolve) => {
			gate.open = resolve;
		});
		state.spaceFloors.s1 = { since: 100 };
		state.spaceFloors.s2 = { since: 200 };
		setHead([row("a")]);
		const log = mount({ args });
		await Promise.resolve();

		setArgs({ space: "s2" });
		setHead([row("b")], { space: "s2" }, 200);
		await waitFor(() => {
			expect(log.rows()?.map((entry) => entry._id)).toEqual(["b"]);
		});
		expect(state.headArgs.at(-1)).toEqual({ space: "s2", since: 200 });

		gate.open?.();
		await Promise.resolve();
		await Promise.resolve();
		expect(state.headArgs.at(-1)).toEqual({ space: "s2", since: 200 });
		expect(log.rows()?.map((entry) => entry._id)).toEqual(["b"]);
		expect(log.failed()).toBe(false);
	});
});

describe("useFlooredLog head roots", () => {
	it("disposes a key's head root when the args change, and the last one on unmount", async () => {
		const [args, setArgs] = createSignal<Args>({ space: "s1" });
		setHead([row("a")], { space: "s1" });
		state.headDisposals = 0;
		const log = mount({ args });
		await waitFor(() => {
			expect(log.rows()?.map((entry) => entry._id)).toEqual(["a"]);
		});
		expect(state.headDisposals).toBe(0);

		setArgs({ space: "s2" });
		expect(state.headDisposals).toBe(1);

		dispose?.();
		expect(state.headDisposals).toBe(2);
	});
});

describe("useFlooredLog headMax", () => {
	it("with headMax set, a full head restarts from a fresh floor", async () => {
		const [args] = createSignal<Args>({});
		state.floor = { since: 100 };
		setHead([row("a")]);
		state.listBefore.mockResolvedValueOnce(page([row("o")], "c1", true));
		const log = createRoot((disposeRoot) => {
			dispose = disposeRoot;
			return useFlooredLog<Row, Args>({
				queries: QUERIES,
				pageSize: PAGE_SIZE,
				start: () => true,
				args,
				headMax: 3,
			});
		});
		await waitFor(() => {
			expect(log.canLoadMore()).toBe(true);
		});
		await log.loadMore();
		expect(log.rows()?.map((entry) => entry._id)).toEqual(["a", "o"]);

		// The head now holds three rows: the floor is read again, lower
		// rows that were cut come back as the head of the new floor.
		setHead([row("a"), row("b"), row("c")], {}, 100);
		state.floor = { since: 50 };
		setHead([row("x")], {}, 50);
		await waitFor(() => {
			expect(log.rows()?.map((entry) => entry._id)).toEqual(["x"]);
		});
		expect(state.floorCalls).toBe(2);
		expect(log.canLoadMore()).toBe(true);

		state.listBefore.mockResolvedValueOnce(page([row("y")], "c9", true));
		await log.loadMore();
		expect(state.listBefore).toHaveBeenLastCalledWith({
			before: 50,
			paginationOpts: { numItems: PAGE_SIZE, cursor: null },
		});
		expect(log.rows()?.map((entry) => entry._id)).toEqual(["x", "y"]);
	});

	it("without headMax a full head is served as is", async () => {
		state.floor = { since: 100 };
		setHead([row("a"), row("b"), row("c")]);
		const log = mount();
		await waitFor(() => {
			expect(log.rows()?.map((entry) => entry._id)).toEqual([
				"a",
				"b",
				"c",
			]);
		});
		expect(state.floorCalls).toBe(1);
	});
});

function mountWithHeadMax(headMax: number) {
	const [args] = createSignal<Args>({});
	return createRoot((disposeRoot) => {
		dispose = disposeRoot;
		return useFlooredLog<Row, Args>({
			queries: QUERIES,
			pageSize: PAGE_SIZE,
			start: () => true,
			args,
			headMax,
		});
	});
}

describe("useFlooredLog headMax re-floor guards", () => {
	it("a head that reads the same floor again stops re-flooring", async () => {
		state.floor = { since: 100 };
		setHead([row("a"), row("b"), row("c")], {}, 100);
		const log = mountWithHeadMax(3);
		await waitFor(() => {
			expect(log.rows()?.map((entry) => entry._id)).toEqual([
				"a",
				"b",
				"c",
			]);
		});
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(state.floorCalls).toBe(2);
	});

	it("keepPreviousData does not re-trip on the old full head after a re-floor", async () => {
		state.keepPrevious = true;
		state.floorQueue = [{ since: 100 }, { since: 50 }];
		state.floor = { since: 50 };
		setHead([row("a"), row("b"), row("c")], {}, 100);
		const log = mountWithHeadMax(3);
		await waitFor(() => {
			expect(state.floorCalls).toBe(2);
		});
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(state.floorCalls).toBe(2);
		setHead([row("x")], {}, 50);
		await waitFor(() => {
			expect(log.rows()?.map((entry) => entry._id)).toEqual(["x"]);
		});
	});
});
