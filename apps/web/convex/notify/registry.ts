import { v, type Infer } from "convex/values";

import { chatIngestAlert } from "./kinds/chatIngestAlert.ts";
import { chatSuggestionsReady } from "./kinds/chatSuggestionsReady.ts";
import { doorAlert } from "./kinds/doorAlert.ts";
import { eventEndingSoon } from "./kinds/eventEndingSoon.ts";
import { eventStartingSoon } from "./kinds/eventStartingSoon.ts";
import { guestAccessChanged } from "./kinds/guestAccessChanged.ts";
import { guestExpired } from "./kinds/guestExpired.ts";
import { guestExpiringSoon } from "./kinds/guestExpiringSoon.ts";
import { lifecycleAlert } from "./kinds/lifecycleAlert.ts";
import { newApplication } from "./kinds/newApplication.ts";
import { occupancyAlert } from "./kinds/occupancyAlert.ts";
import { perkAdded } from "./kinds/perkAdded.ts";
import { perkExpiringSoon } from "./kinds/perkExpiringSoon.ts";
import { perkRequested } from "./kinds/perkRequested.ts";
import { perkRequestOutcome } from "./kinds/perkRequestOutcome.ts";
import { perkRequestsPending } from "./kinds/perkRequestsPending.ts";
import { projectAssigned } from "./kinds/projectAssigned.ts";
import { taskAssigned } from "./kinds/taskAssigned.ts";
import type { AnyKindDefinition } from "./types.ts";

/** Every notification kind. Adding one = one file in `kinds/` + one entry
 *  here; {@link kindValidator} follows. */
export const KINDS = {
	eventStartingSoon,
	eventEndingSoon,
	newApplication,
	doorAlert,
	guestExpiringSoon,
	guestExpired,
	guestAccessChanged,
	taskAssigned,
	projectAssigned,
	lifecycleAlert,
	occupancyAlert,
	perkRequested,
	perkRequestsPending,
	perkAdded,
	perkRequestOutcome,
	perkExpiringSoon,
	chatSuggestionsReady,
	chatIngestAlert,
};

export type KindName = keyof typeof KINDS;

/** The payload `notify(ctx, kind, payload)` must pass for `kind`. */
export type PayloadOf<Kind extends KindName> = Infer<
	(typeof KINDS)[Kind]["payload"]
>;

const KIND_NAMES = Object.keys(KINDS) as KindName[];

export const kindValidator = v.union(
	...KIND_NAMES.map((kind) => v.literal(kind))
);

/** The kinds the daily digest emails. */
export const DIGEST_KINDS: KindName[] = KIND_NAMES.filter(
	(kind) => KINDS[kind].delivery === "digest"
);

/** Whether `kind` is a registered kind the daily digest emails. */
export function isDigestKind(kind: string): kind is KindName {
	return DIGEST_KINDS.some((name) => name === kind);
}

/** The definition behind a kind name, with its payload widened. Callers are
 *  typed at `notify`, so dispatch can treat every kind alike. */
export function kindDefinition(kind: KindName): AnyKindDefinition {
	return KINDS[kind];
}
