/* oxlint-disable eslint/no-restricted-imports -- this module is the wrapper the rule points to: it must import convex-solidjs's useQuery to keep the query warm after unmount */
import { useQuery as useConvexQuery } from "convex-solidjs";
import type { FunctionArgs, FunctionReference } from "convex/server";
import {
	createComputed,
	createMemo,
	on,
	onCleanup,
	type Accessor,
} from "solid-js";

import { LINGER_TTL, retain } from "./queryKeeper.ts";

type MaybeAccessor<Value> = Value | Accessor<Value>;

/** convex-solidjs's options (`enabled`, `initialData`, `keepPreviousData`),
 *  read off its signature: the parameter is `T | Accessor<T>`, and this is `T`. */
type ConvexQueryOptions<Query extends FunctionReference<"query">> = ReturnType<
	Extract<
		NonNullable<Parameters<typeof useConvexQuery<Query>>[2]>,
		() => unknown
	>
>;

/** The app's options: convex-solidjs's, plus the keeper's `linger`. */
type QueryOptions<Query extends FunctionReference<"query">> =
	ConvexQueryOptions<Query> & {
		/** Hand the query to the keeper when its reader goes away. Off for a
		 *  one-shot read nobody comes back to. @default true */
		linger?: boolean;
	};

function resolve<Value>(value: MaybeAccessor<Value>): Value {
	return typeof value === "function" ? (value as Accessor<Value>)() : value;
}

/**
 * The app's `useQuery`: `convex-solidjs`'s, with `keepPreviousData` on by
 * default and a linger on the way out. When the reader goes away (unmount or
 * new args), the query is handed to the keeper for `LINGER_TTL`, so coming
 * back reads it at once; `linger: false` skips that.
 */
export function useQuery<Query extends FunctionReference<"query">>(
	query: Query,
	args: MaybeAccessor<FunctionArgs<Query>>,
	options?: MaybeAccessor<QueryOptions<Query>>
) {
	const resolvedOptions = createMemo(() => ({
		keepPreviousData: true,
		...resolve(options ?? {}),
	}));
	// Passed as an accessor, read inside convex-solidjs's own tracked scopes.
	const result = useConvexQuery(query, args, resolvedOptions);
	createComputed(
		on(
			[
				() => resolve(args),
				() => resolvedOptions().enabled,
				() => resolvedOptions().linger,
			],
			([current, enabled, linger]) => {
				if (enabled === false || linger === false) return;
				onCleanup(() => {
					retain(query, current, LINGER_TTL);
				});
			}
		)
	);
	return result;
}
