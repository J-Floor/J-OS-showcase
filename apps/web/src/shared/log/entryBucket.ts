import type { ActivityKind } from "../../../convex/lib/activity/kinds.ts";
import type { LogEntry } from "../../../convex/lib/activity/read.ts";

import { MODULE_LABEL } from "./moduleLabels.ts";

type PersonKind = Extract<ActivityKind, `person.${string}`>;

/** A person's log mixes many sorts of row under one module, so each sort of
 *  person row gets its own filter chip. */
const PERSON_BUCKET: Record<PersonKind, string> = {
	"person.transition": "Transitions",
	"person.merge": "Transitions",
	"person.field_edit": "Field edits",
	"person.board_task": "Board tasks",
	"person.step": "Onboarding steps",
	"person.email": "Emails",
	"person.wifi_open": "Wi-Fi",
	"person.note_added": "Notes",
	"person.host_set": "Hosting",
};

function isPersonKind(kind: string): kind is PersonKind {
	return Object.hasOwn(PERSON_BUCKET, kind);
}

/** The filter chip a row falls under: its sort for a person row, else its
 *  module. */
export function bucketOf(entry: Pick<LogEntry, "kind" | "module">): string {
	return isPersonKind(entry.kind)
		? PERSON_BUCKET[entry.kind]
		: MODULE_LABEL[entry.module];
}
