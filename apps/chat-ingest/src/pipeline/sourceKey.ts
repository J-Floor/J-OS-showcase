import type { ChatSuggestion } from "../contract.ts";

function compare(left: string, right: string): number {
	if (left < right) return -1;
	return left > right ? 1 : 0;
}

export function sourceKey(
	kind: ChatSuggestion["kind"],
	messageIds: string[]
): string {
	return `${kind}:${[...messageIds].sort(compare).join(",")}`;
}
