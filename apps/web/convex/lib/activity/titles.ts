// The title of each log row: what happened, in the board's words. The server writes it on every
// row (`title` on a LogEntry), so the web log and the CLI read one wording. Icons, links and detail
// lines stay in the web (`src/shared/log/entryBody.ts`).
import type { LockSlot } from "../doorLocks.ts";
import { jobLabel } from "../jobNames.ts";
import type { EventType, Stage, Tier } from "../lifecycleTypes.ts";
import { PERK_REQUEST_STATUS_LABELS } from "../perks.ts";
import { STAGE_LABEL, TIER_LABEL } from "../statusLabel.ts";

import type { ActivityDetails } from "./details.ts";
import type { ActivityKind } from "./kinds.ts";
import {
	EMAIL_LABEL,
	FIELD_LABEL,
	OUTCOME_PHRASE,
	STEP_LABEL,
} from "./labels.ts";

/** What a title reads: the row's kind, its details, and for a door row its outcome and lock. */
export type TitleSource = {
	kind: ActivityKind;
	details: ActivityDetails;
	outcome?: keyof typeof OUTCOME_LABEL;
	slot?: LockSlot;
};

/** The short outcome word for the door log's outcome column. */
export const OUTCOME_LABEL = {
	ok: "Ok",
	partial: "Partial",
	failed: "Failed",
	"dry-run": "Dry run",
	busy: "Busy",
} as const;

/** The board's name for each lock. */
export const SLOT_LABEL: Record<LockSlot, string> = {
	downstairs: "Downstairs",
	upstairs: "Upstairs",
};

/** The board's sentence for each event the machine records. */
const EVENT_LABEL: Record<EventType, string> = {
	VERIFY_EMAIL: "Verified their email address",
	SET_SCORE: "Scored by the board",
	APPROVE_GUEST: "Approved as a guest",
	APPROVE_MEMBER: "Approved as a member",
	DENY: "Application turned down",
	UNDENY: "Turn-down undone",
	ONBOARDING_PROGRESSED: "Finished onboarding",
	PROMOTE_TO_MEMBER: "Upgraded from guest to member",
	PROMOTE_TO_BOARD: "Joined the board",
	SET_ROLE: "Role changed by the board",
	IMPORT: "Imported from the old Notion workspace",
	GRANT_CORE: "Made a core member",
	REVOKE_CORE: "Core membership removed",
	EXTEND_WINDOW: "Guest access extended",
	WINDOW_EXPIRED: "Guest access ran out",
	KICK_OUT: "Kicked out",
	MARK_LEFT: "Left the space",
	RE_ADMIT: "Re-admitted",
	REAPPLY: "Applied again",
};

/** Event names in stored history that the machine no longer writes. The audit log keeps what was
 *  written at the time, so these stay readable. Deleting an entry does not delete the rows it names. */
const LEGACY_EVENT_LABEL: Record<string, string> = {
	SUBMIT: "Applied to join",
	SIGN_AGREEMENT: "Signed the agreement",
	// Written by the seed's fixture history, and by the earliest sign-ups.
	SIGN_UP: "Signed up",
	// Renamed to SET_ROLE.
	SET_STAFF: "Role changed by the board",
};

/** Falls back to the raw token rather than hiding an event we forgot to name. */
function eventLabel(event: string | undefined): string {
	if (event === undefined) return "Changed";
	return Object.hasOwn(EVENT_LABEL, event)
		? EVENT_LABEL[event as EventType]
		: (LEGACY_EVENT_LABEL[event] ?? event);
}

// Sentence case for a sentence: the tier and stage labels are written for a column header.
function nowIn(tierLabel: string, stageLabel: string): string {
	// oxlint-disable-next-line eslint/no-restricted-properties -- sentence-casing data strings, not UI text
	return `Now ${tierLabel.toLowerCase()}, ${stageLabel.toLowerCase()}`;
}

/** "member.active" as the board reads it. */
export function stateLabel(state: string | undefined): string | undefined {
	if (state === undefined) return undefined;
	const [tier, stage] = state.split(".");
	const tierLabel = TIER_LABEL[tier as Tier] as string | undefined;
	const stageLabel = STAGE_LABEL[stage as Stage] as string | undefined;
	return tierLabel === undefined || stageLabel === undefined
		? state
		: nowIn(tierLabel, stageLabel);
}

/** "Completed onboarding step: document" → "Completed the agreement". */
export function stepLabel(step: unknown): string {
	return typeof step === "string" ? (STEP_LABEL[step] ?? step) : "a step";
}

/** Board-facing name for a field the audit log recorded an edit to. */
export function fieldLabel(field: string | undefined): string {
	return field === undefined ? "A field" : (FIELD_LABEL[field] ?? field);
}

export function emailLabel(kind: unknown): string {
	return typeof kind === "string"
		? (EMAIL_LABEL[kind] ?? kind)
		: "notification";
}

/** A door audit row records the override it moved to. */
// dry-ignore -- same if-then-ternary shape as booleanSegment in the design system Table filter, but it words a door override and that one maps a filter value
function doorEventLabel(override: unknown): string {
	if (override === "force_off") return "Door access blocked by the board";
	return override === "force_on"
		? "Door access forced open by the board"
		: "Door override cleared — back to normal rules";
}

/** "the Downstairs door". */
function doorName(slot: LockSlot | undefined): string {
	return slot === undefined ? "a door" : `the ${SLOT_LABEL[slot]} door`;
}

/** A door action whose outcome was never recorded: it names the operation and the door, and says
 *  the result is unknown rather than implying either way. */
function doorActionUnrecorded(
	action: "unlock" | "lock",
	slot: LockSlot | undefined
): string {
	const noun = action === "lock" ? "Lock" : "Unlock";
	return `${noun} of ${doorName(slot)} (result not recorded)`;
}

/** A door the person unlocked or locked from the app. A failed one says so:
 *  "Unlocked" on a door that never opened would be a false alibi. */
export function doorActionLabel(
	action: "unlock" | "lock",
	slot: LockSlot | undefined,
	outcome: keyof typeof OUTCOME_LABEL
): string {
	if (outcome === "busy")
		return `Tried to ${action} ${doorName(slot)} — the lock was still busy`;
	if (outcome !== "ok")
		return `Tried to ${action} ${doorName(slot)} — failed`;
	return `${action === "lock" ? "Locked" : "Unlocked"} ${doorName(slot)}`;
}

/** A grant or revoke of door access, worded by its outcome: a failed or dry-run grant must not
 *  read "Granted". */
function doorAccessLabel(
	isGrant: boolean,
	outcome: keyof typeof OUTCOME_LABEL | undefined
): string {
	if (outcome === undefined)
		return `${isGrant ? "Grant" : "Revoke"} of door access (result not recorded)`;
	const noun = isGrant ? "Granted" : "Revoked";
	if (outcome === "ok") return `${noun} door access`;
	return `${isGrant ? "Grant" : "Revoke"} of door access — ${OUTCOME_PHRASE[outcome]}`;
}

/** The step a board task or onboarding step completed, as recorded. */
function stepOf(details: ActivityDetails): string {
	return details.type === "step" ? details.stepId : "a step";
}

/** The email template a person was sent, as recorded. */
function templateOf(details: ActivityDetails): string | undefined {
	return details.type === "email" ? details.template : undefined;
}

/** The field an update edited, by its board name. */
function fieldNameOf(details: ActivityDetails): string {
	return details.type === "fieldEdit" ? fieldLabel(details.field) : "A field";
}

/** "Weather check failed", "Old applicant cleanup: 3". */
function jobTitle(run: Extract<ActivityDetails, { type: "job" }>): string {
	const name = jobLabel(run.job);
	if (run.outcome === "failed") return `${name} failed`;
	if (run.outcome === "recovered") return `${name} works again`;
	if (run.count === undefined) return `${name}: done`;
	return `${name}: ${run.count === 0 ? "nothing to do" : String(run.count)}`;
}

function constant(title: string): (entry: TitleSource) => string {
	return () => title;
}

/** The title of each kind, typed over every `ActivityKind`: a new kind fails to compile until it has one. */
const TITLE_BY_KIND: Record<ActivityKind, (entry: TitleSource) => string> = {
	// people
	"person.transition": (entry) =>
		entry.details.type === "transition"
			? eventLabel(entry.details.event)
			: "Changed",
	"person.field_edit": (entry) => `${fieldNameOf(entry.details)} changed`,
	"person.board_task": (entry) =>
		`Board task done — ${stepOf(entry.details)}`,
	"person.step": (entry) => `Completed ${stepLabel(stepOf(entry.details))}`,
	"person.email": (entry) =>
		`Email sent — ${emailLabel(templateOf(entry.details))}`,
	"person.merge": constant("Merged a duplicate record"),
	"person.wifi_open": constant("Opened Wi-Fi"),
	"person.note_added": constant("Added a note"),
	"person.host_set": constant("Set the host"),
	"application.submitted": constant("Submitted an application"),
	"application.confirmed": constant("Confirmed an application"),
	"application.scored": constant("Application scored"),
	"agreement.signed": constant("Signed the agreement"),
	"visitor.registered": constant("Registered a visitor"),
	"visitor.confirmed": constant("Confirmed a visitor"),
	// door
	"door.unlock": (entry) =>
		entry.outcome === undefined
			? doorActionUnrecorded("unlock", entry.slot)
			: doorActionLabel("unlock", entry.slot, entry.outcome),
	"door.lock": (entry) =>
		entry.outcome === undefined
			? doorActionUnrecorded("lock", entry.slot)
			: doorActionLabel("lock", entry.slot, entry.outcome),
	"door.grant": (entry) => doorAccessLabel(true, entry.outcome),
	"door.revoke": (entry) => doorAccessLabel(false, entry.outcome),
	"door.override": (entry) =>
		entry.details.type === "doorOverride"
			? doorEventLabel(entry.details.state)
			: "Door override changed",
	// perks
	"perk.created": constant("Created a perk"),
	"perk.updated": constant("Edited a perk"),
	"perk.deleted": constant("Deleted a perk"),
	"perkRequest.requested": constant("Requested a perk"),
	"perkRequest.status": (entry) =>
		entry.details.type === "perkRequest"
			? `${PERK_REQUEST_STATUS_LABELS[entry.details.status]} request`
			: "Perk request updated",
	// events
	"event.created": constant("Created an event"),
	"event.updated": constant("Edited an event"),
	"event.deleted": constant("Deleted an event"),
	"event.checked_in": constant("Checked in to an event"),
	// inventory
	"inventory.category_created": constant("Added a category"),
	"inventory.category_updated": constant("Edited a category"),
	"inventory.category_removed": constant("Removed a category"),
	"inventory.item_type_created": constant("Added an item type"),
	"inventory.item_type_updated": constant("Edited an item type"),
	"inventory.item_type_removed": constant("Removed an item type"),
	"inventory.item_created": constant("Added an item"),
	"inventory.item_updated": constant("Edited an item"),
	"inventory.item_removed": constant("Removed an item"),
	// tasks
	"project.created": constant("Created a project"),
	"project.updated": constant("Edited a project"),
	"project.removed": constant("Removed a project"),
	"task.created": constant("Created a task"),
	"task.updated": constant("Edited a task"),
	"task.removed": constant("Removed a task"),
	// tv
	"tv.slide_created": constant("Created a TV slide"),
	"tv.slide_updated": constant("Edited a TV slide"),
	"tv.slide_moved": constant("Moved a TV slide"),
	"tv.slide_deleted": constant("Deleted a TV slide"),
	"tv.config_saved": constant("Saved the TV rotation"),
	"tv.config_slide_added": constant("Added a slide to the TV rotation"),
	"tv.config_slide_updated": constant("Edited a slide in the TV rotation"),
	"tv.config_slide_moved": constant("Moved a slide in the TV rotation"),
	"tv.config_slide_removed": constant("Removed a slide from the TV rotation"),
	"tv.config_slides_reordered": constant("Reordered the TV rotation"),
	"tv.pack_imported": constant("Imported a TV pack"),
	"tv.transition_set": constant("Set the TV transition"),
	"tv.device_paired": constant("Paired a TV"),
	"tv.device_schedule_set": constant("Set a TV schedule"),
	"tv.device_revoked": constant("Revoked a TV"),
	"tv.device_deleted": constant("Deleted a TV"),
	// space
	"wifi.updated": constant("Updated Wi-Fi"),
	// chat
	"chatSuggestion.approved": constant("Approved a chat suggestion"),
	"chatSuggestion.rejected": constant("Rejected a chat suggestion"),
	"chatSuggestion.done": constant("Marked a chat suggestion done"),
	"chatSuggestion.deleted": constant("Deleted a chat suggestion"),
	// cli
	"cli.login_approved": constant("Approved a CLI sign-in"),
	"cli.login_denied": constant("Denied a CLI sign-in"),
	"cli.signed_in": constant("Signed in a CLI"),
	"cli.session_revoked": constant("Ended a CLI session"),
	"cli.command_approved": constant("Approved CLI commands"),
	"cli.command_denied": constant("Denied CLI commands"),
	// system
	"system.job_run": (entry) =>
		entry.details.type === "job" ? jobTitle(entry.details) : UNKNOWN_TITLE,
	"system.retention": constant("Cleaned up old entries"),
	"system.suggestions_received": constant("Received chat suggestions"),
	"system.suggestions_purged": constant("Purged old chat suggestions"),
	"system.prospects_purged": constant("Purged old applicants"),
};

/** The title a row with no title of its own reads: a kind this build does not know (written by a
 *  newer one). */
const UNKNOWN_TITLE = "Activity";

/** The title of a row. */
export function titleOf(entry: TitleSource): string {
	return Object.hasOwn(TITLE_BY_KIND, entry.kind)
		? TITLE_BY_KIND[entry.kind](entry)
		: UNKNOWN_TITLE;
}
