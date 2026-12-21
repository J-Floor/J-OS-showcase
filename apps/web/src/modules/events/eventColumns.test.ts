// @vitest-environment happy-dom
import { expect, test } from "vitest";

import type { Doc } from "../../../convex/_generated/dataModel";
import { SITE_TIMEZONE } from "../../../convex/lib/time.ts";
import { formatDateIn } from "../../shared/time.ts";

import { eventColumns } from "./eventColumns.tsx";
import { eventRows, type EventRow } from "./eventRows.ts";

const STARTS = Date.UTC(2026, 9, 8, 18);
const ENDS = Date.UTC(2026, 9, 9, 2);
const doc = {
	_id: "e1",
	name: "Demo night",
	startsAt: STARTS,
	endsAt: ENDS,
} as unknown as Doc<"events">;
const suggestion = {
	_id: "s1",
	payload: {
		kind: "event",
		event: { name: "Raclette", eventKind: "change" },
	},
} as unknown as Doc<"chatSuggestions">;
const [suggested, event] = eventRows([doc], [suggestion]) as [
	EventRow,
	EventRow,
];

function column(key: string) {
	return eventColumns().find(
		(candidate) =>
			(candidate.id ??
				(candidate as { accessorKey?: string }).accessorKey) === key
	);
}

test("the name shares the leftover width, and the dates fit what they show", () => {
	expect(column("name")?.size).toBeUndefined();
	expect(column("startsAt")?.size).toBe("content");
	expect(column("endsAt")?.size).toBe("content");
	const starts = column("startsAt")?.measureText;
	const ends = column("endsAt")?.measureText;
	if (typeof starts !== "function" || typeof ends !== "function")
		throw new Error("the date columns must measure the text they show");
	expect(starts(event)).toBe(formatDateIn(STARTS, SITE_TIMEZONE));
	expect(ends(event)).toBe(formatDateIn(ENDS, SITE_TIMEZONE));
	expect(starts(suggested)).toBe("No date");
	expect(suggested.suggestion && suggested.note).toBe("Changes an event");
});

test("there is no actions column", () => {
	const ids = eventColumns().map((candidate) => candidate.id);
	expect(ids).not.toContain("actions");
	expect(column("actions")).toBeUndefined();
});
