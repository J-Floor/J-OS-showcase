// @vitest-environment happy-dom
import { cleanup, render, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { LogEntry } from "../../../convex/lib/activity/read.ts";

import { useLogSearch, type LogSearch } from "./useLogSearch.ts";

const client = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock("convex-solidjs", () => ({ useConvexClient: () => client }));

afterEach(() => {
	cleanup();
	client.query.mockReset();
});

function match(id: string): LogEntry {
	return { _id: id, at: 1_800_000_000_000 } as unknown as LogEntry;
}

/** Mounts the hook and hands back its handle. */
function mount(): { search: () => LogSearch } {
	let handle: LogSearch | undefined;
	render(() => {
		handle = useLogSearch(() => ({ text: "coffee" }));
		return null;
	});
	return {
		search: () => {
			if (handle === undefined) throw new Error("hook not mounted");
			return handle;
		},
	};
}

describe("useLogSearch", () => {
	it("keeps the matches already shown when a later page fails, and retries", async () => {
		client.query
			.mockResolvedValueOnce({
				page: [match("m1"), match("m2")],
				continueCursor: "c1",
				isDone: false,
			})
			.mockRejectedValueOnce(new Error("offline"))
			.mockResolvedValueOnce({
				page: [match("m3")],
				continueCursor: "c2",
				isDone: true,
			});
		const { search } = mount();
		await waitFor(() => {
			expect(
				search()
					.rows()
					?.map((row) => row._id)
			).toEqual(["m1", "m2"]);
		});

		search().loadMore();
		await waitFor(() => {
			expect(search().loadMoreFailed()).toBe(true);
		});
		expect(
			search()
				.rows()
				?.map((row) => row._id)
		).toEqual(["m1", "m2"]);
		expect(search().failed()).toBe(false);

		search().loadMore();
		await waitFor(() => {
			expect(
				search()
					.rows()
					?.map((row) => row._id)
			).toEqual(["m1", "m2", "m3"]);
		});
		expect(search().loadMoreFailed()).toBe(false);
	});

	it("sends the page the args name to api.log.search", async () => {
		client.query.mockResolvedValueOnce({
			page: [],
			continueCursor: "c1",
			isDone: true,
		});
		render(() => {
			useLogSearch(() => ({ text: "coffee", page: "space" }));
			return null;
		});
		await waitFor(() => {
			expect(client.query).toHaveBeenCalled();
		});
		expect(client.query.mock.calls[0]?.[1]).toMatchObject({
			text: "coffee",
			page: "space",
		});
	});

	it("reports a failed first page as failed, with no matches", async () => {
		client.query.mockRejectedValueOnce(new Error("offline"));
		const { search } = mount();
		await waitFor(() => {
			expect(search().failed()).toBe(true);
		});
		expect(search().rows()).toBeUndefined();
	});
});
