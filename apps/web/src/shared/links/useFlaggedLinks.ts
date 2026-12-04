import { createMemo, type Accessor } from "solid-js";

import { api } from "../../../convex/_generated/api";
import { useQuery } from "../data/useQuery.ts";

function sameUrls(left: string[], right: string[]): boolean {
	return (
		left.length === right.length &&
		left.every((url, index) => url === right[index])
	);
}

/** The flagged ones among these URLs, with their threat type. Nothing is
 *  asked for an empty list; clean and unchecked links are absent. The query
 *  args change only when the URLs do, and a finished lookup is not kept. */
export function useFlaggedLinks(
	urls: Accessor<string[]>
): Accessor<Record<string, string>> {
	const list = createMemo(urls, [], { equals: sameUrls });
	const flagged = useQuery(
		api.linkSafety.flagged,
		() => ({ urls: list() }),
		() => ({ enabled: list().length > 0, linger: false })
	);
	return () => flagged.data() ?? {};
}
