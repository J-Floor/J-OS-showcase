import { useConvexClient } from "convex-solidjs";
import type { FunctionArgs } from "convex/server";
import { err } from "neverthrow";
import {
	createEffect,
	createMemo,
	on,
	onCleanup,
	untrack,
	type Accessor,
} from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { LogEntry } from "../../../convex/lib/activity/read.ts";
import { LOG_PAGE_SIZE } from "../../../convex/lib/constants.ts";
import { call } from "../../lib/call.ts";
import { createPager } from "../data/cursorPager.ts";

/** The search arguments the log's search takes, without its paging. */
export type LogSearchArgs = Omit<
	FunctionArgs<typeof api.log.search>,
	"paginationOpts"
>;

export type LogSearch = {
	/** The matches so far, best first; undefined until the first page lands. */
	rows: Accessor<LogEntry[] | undefined>;
	/** The first page failed: there are no matches to show. */
	failed: Accessor<boolean>;
	/** A later page failed: the matches so far stay, and `loadMore` retries. */
	loadMoreFailed: Accessor<boolean>;
	loadingMore: Accessor<boolean>;
	/** Asks for the next page. A no-op while one is in flight or none is left. */
	loadMore: () => void;
	/** Asks again for whatever failed: the first page, or the page after the
	 *  matches shown. A no-op when nothing failed. */
	retry: () => void;
};

/**
 * Paged search matches, one `api.log.search` call per page from the cursor
 * the last one returned. New args start again from the first page; a page
 * still in flight for the old args is dropped by the pager's generation.
 */
export function useLogSearch(args: Accessor<LogSearchArgs>): LogSearch {
	const client = useConvexClient();
	const argsKey = createMemo(() => JSON.stringify(args()));
	const pager = createPager<LogEntry>({
		awaitsFirst: true,
		load: async (cursor) => {
			if (!client) return err({ code: "Unknown", message: "No client." });
			return call(
				client.query(api.log.search, {
					...untrack(args),
					paginationOpts: { numItems: LOG_PAGE_SIZE, cursor },
				}),
				"Could not search the log."
			);
		},
	});
	function sourceOf(): "ready" | "unavailable" {
		return client ? "ready" : "unavailable";
	}

	createEffect(
		on(argsKey, () => {
			void pager.send({ type: "reset" });
			void pager.send({ type: "request", source: sourceOf() });
		})
	);
	onCleanup(() => {
		void pager.send({ type: "reset" });
	});

	const state = pager.state;
	return {
		rows: () => (state().landed ? state().rows : undefined),
		failed: () => state().status === "firstFailed",
		loadMoreFailed: () => state().status === "moreFailed",
		loadingMore: () => state().status === "loading",
		loadMore: () => {
			void pager.send({ type: "request", source: sourceOf() });
		},
		retry: () => {
			void pager.send({ type: "retry" });
		},
	};
}
