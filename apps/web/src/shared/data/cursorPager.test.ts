import { describe, expect, it } from "vitest";

import {
	startPagerState,
	mergeRows,
	step,
	type Page,
	type PagerEvent,
	type PagerState,
	type PagerStatus,
} from "./cursorPager.ts";

type Row = { _id: string };

function row(id: string): Row {
	return { _id: id };
}

function page(
	ids: string[],
	continueCursor: string | null,
	isDone = false
): Page<Row> {
	return { page: ids.map((id) => row(id)), continueCursor, isDone };
}

function idsOf(rows: Row[]): string[] {
	return rows.map((entry) => entry._id);
}

/** A state with the given status and the other fields a test needs. */
function at(
	status: PagerStatus,
	overrides: Partial<PagerState<Row>> = {}
): PagerState<Row> {
	return {
		...startPagerState<Row>(false, 1),
		status,
		...overrides,
	};
}

describe("mergeRows", () => {
	it("keeps order and drops rows present in both lists", () => {
		expect(
			idsOf(mergeRows([row("a"), row("b")], [row("b"), row("c")]))
		).toEqual(["a", "b", "c"]);
	});
});

describe("pager: request", () => {
	// Table: status before, source, then the status after and whether a fetch starts.
	const cases: {
		name: string;
		from: PagerStatus;
		landed: boolean;
		source: "ready" | "pending" | "unavailable";
		to: PagerStatus;
		fetches: boolean;
	}[] = [
		{
			name: "idle + ready fetches",
			from: "idle",
			landed: true,
			source: "ready",
			to: "loading",
			fetches: true,
		},
		{
			name: "moreFailed + ready retries the same page",
			from: "moreFailed",
			landed: true,
			source: "ready",
			to: "loading",
			fetches: true,
		},
		{
			name: "loading ignores a second request",
			from: "loading",
			landed: true,
			source: "ready",
			to: "loading",
			fetches: false,
		},
		{
			name: "done ignores a request",
			from: "done",
			landed: true,
			source: "ready",
			to: "done",
			fetches: false,
		},
		{
			name: "firstFailed ignores a request",
			from: "firstFailed",
			landed: false,
			source: "ready",
			to: "firstFailed",
			fetches: false,
		},
		{
			name: "no client, nothing landed, fails the search",
			from: "idle",
			landed: false,
			source: "unavailable",
			to: "firstFailed",
			fetches: false,
		},
		{
			name: "no client, rows shown, stays idle",
			from: "idle",
			landed: true,
			source: "unavailable",
			to: "idle",
			fetches: false,
		},
		{
			name: "pending does not fetch",
			from: "idle",
			landed: true,
			source: "pending",
			to: "idle",
			fetches: false,
		},
	];
	it.each(cases)("$name", (testCase) => {
		const before = at(testCase.from, {
			landed: testCase.landed,
			awaitsFirst: !testCase.landed,
		});
		const next = step(before, { type: "request", source: testCase.source });
		expect(next.state.status).toBe(testCase.to);
		expect(next.fetch !== undefined).toBe(testCase.fetches);
	});

	it("pending marks the load deferred; a ready request clears it", () => {
		const deferred = step(at("idle"), {
			type: "request",
			source: "pending",
		});
		expect(deferred.state.deferred).toBe(true);
		const ran = step(deferred.state, { type: "request", source: "ready" });
		expect(ran.state.deferred).toBe(false);
	});

	it("a request from done still clears a deferred load", () => {
		const next = step(at("done", { deferred: true }), {
			type: "request",
			source: "ready",
		});
		expect(next.state.deferred).toBe(false);
		expect(next.fetch).toBeUndefined();
	});
});

describe("pager: landed and failed", () => {
	it("a landed page appends in order, moves the cursor, and goes idle", () => {
		const loading = at("loading", {
			rows: [row("a")],
			landed: true,
			cursor: "c0",
		});
		const next = step(loading, {
			type: "landed",
			generation: 1,
			page: page(["b", "a"], "c1"),
		});
		expect(next.state.status).toBe("idle");
		expect(next.state.rows.map((entry) => entry._id)).toEqual(["a", "b"]);
		expect(next.state.cursor).toBe("c1");
		expect(next.state.landed).toBe(true);
	});

	it("a last page moves to done", () => {
		const next = step(at("loading"), {
			type: "landed",
			generation: 1,
			page: page(["x"], null, true),
		});
		expect(next.state.status).toBe("done");
	});

	it("a failed first page is firstFailed with no rows, and a failed later page is moreFailed", () => {
		const first = step(
			at("loading", { landed: false, awaitsFirst: true }),
			{
				type: "failed",
				generation: 1,
			}
		);
		expect(first.state.status).toBe("firstFailed");
		expect(first.state.landed).toBe(false);

		const later = step(at("loading", { rows: [row("a")], landed: true }), {
			type: "failed",
			generation: 1,
		});
		expect(later.state.status).toBe("moreFailed");
		expect(later.state.rows.map((entry) => entry._id)).toEqual(["a"]);
	});

	const stale: PagerEvent<Row>[] = [
		{ type: "landed", generation: 0, page: page(["old"], "c") },
		{ type: "failed", generation: 0 },
	];
	it.each(stale)(
		"a $type for an older generation changes nothing",
		(event) => {
			const loading = at("loading", {
				generation: 1,
				rows: [row("a")],
				landed: true,
			});
			expect(step(loading, event).state).toBe(loading);
		}
	);

	it("a page that lands while nothing is in flight changes nothing", () => {
		const idle = at("idle", { landed: true });
		expect(
			step(idle, {
				type: "landed",
				generation: 1,
				page: page(["x"], "c"),
			}).state
		).toBe(idle);
		expect(step(idle, { type: "failed", generation: 1 }).state).toBe(idle);
	});
});

describe("pager: retry and reset", () => {
	it("retry after a failed first page starts again from no cursor, in a new generation", () => {
		const failed = at("firstFailed", {
			generation: 3,
			cursor: "stale",
			landed: false,
			awaitsFirst: true,
		});
		const next = step(failed, { type: "retry" });
		expect(next.state.status).toBe("loading");
		expect(next.state.generation).toBe(4);
		expect(next.fetch).toEqual({ generation: 4, cursor: null });
	});

	it("retry after a failed later page asks for the same cursor again", () => {
		const failed = at("moreFailed", {
			generation: 3,
			cursor: "c2",
			landed: true,
		});
		const next = step(failed, { type: "retry" });
		expect(next.state.generation).toBe(3);
		expect(next.fetch).toEqual({ generation: 3, cursor: "c2" });
	});

	it("retry does nothing unless something failed", () => {
		const idle = at("idle", { landed: true });
		expect(step(idle, { type: "retry" }).state).toBe(idle);
	});

	it("reset clears rows, cursor and deferred, keeps the mode, and bumps the generation", () => {
		const busy = at("loading", {
			generation: 5,
			awaitsFirst: true,
			landed: true,
			rows: [row("a")],
			cursor: "c",
			deferred: true,
		});
		const next = step(busy, { type: "reset" }).state;
		expect(next).toEqual(startPagerState<Row>(true, 6));
	});

	it("a floored reset is landed from the start, so a failed page is moreFailed", () => {
		const reset = step(at("loading", { landed: true }), {
			type: "reset",
		}).state;
		expect(reset.landed).toBe(true);
		expect(reset.awaitsFirst).toBe(false);
	});
});
