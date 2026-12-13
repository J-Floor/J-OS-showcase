/* oxlint-disable max-lines -- one builder per activity kind, in one object: the record type checks every kind is covered at compile time */
import type { TimelineEntry } from "@j-os/design-system";

import type { ActivityDetails } from "../../../convex/lib/activity/details.ts";
import type { ActivityKind } from "../../../convex/lib/activity/kinds.ts";
import type { LogEntry } from "../../../convex/lib/activity/read.ts";
import { PERK_REQUEST_STATUS_LABELS } from "../../../convex/lib/perks.ts";
import { ICONS } from "../icons.ts";

import {
	DOOR_TRIGGER_LABEL,
	doorAccessLabel,
	doorActionLabel,
	doorActionUnrecorded,
	doorEventLabel,
	doorReactionText,
} from "./doorWording.ts";
import { bucketOf } from "./entryBucket.ts";
import {
	emailLabel,
	eventLabel,
	fieldLabel,
	stateLabel,
	stepLabel,
} from "./lifecycleCopy.ts";
import { subjectHref, personHref } from "./logLinks.ts";

/** What a builder adds to a timeline row. `entryBody` adds the id, time,
 *  actor, link and the deleted-subject note. */
type Body = Omit<TimelineEntry, "id" | "at" | "actor" | "href" | "selected">;

/** The row for a kind this build has no builder for (written by a newer one). */
const UNKNOWN_BODY: Body = {
	kind: "Other",
	icon: ICONS.help,
	title: "Activity",
	detail: "Update the app to see this entry",
};

/** A field edit's before/after, without JSON quoting around plain text. */
function describeValue(value: unknown): string {
	if (value === undefined || value === null) return "empty";
	if (typeof value === "string") return value === "" ? "empty" : value;
	return JSON.stringify(value);
}

/** The board name of the field a field edit changed. */
function fieldNameOf(details: ActivityDetails): string {
	return details.type === "fieldEdit" ? fieldLabel(details.field) : "A field";
}

/** "before → after" for a field edit, undefined for any other details. */
function changeOf(details: ActivityDetails): string | undefined {
	if (details.type !== "fieldEdit") return undefined;
	// A field off the allow-list is logged by name only: no values to show.
	if (!("before" in details) && !("after" in details)) return undefined;
	return `${describeValue(details.before)} → ${describeValue(details.after)}`;
}

/** The fields an update changed, by their board names. Names only, no values. */
function fieldsOf(details: ActivityDetails): string | undefined {
	if (details.type === "fields")
		return details.fields.map(fieldLabel).join(", ");
	if (details.type === "fieldEdit") return fieldLabel(details.field);
	return undefined;
}

/** Joins the non-empty parts of a detail line. */
function joined(...parts: (string | undefined)[]): string | undefined {
	const present = parts.filter((part) => part !== undefined && part !== "");
	return present.length === 0 ? undefined : present.join(" — ");
}

/** What a move ("from → to") or a system job's count adds to its row;
 *  undefined for other details. */
function extraOf(details: ActivityDetails): string | undefined {
	if (details.type === "move")
		return `${String(details.from)} → ${String(details.to)}`;
	if (details.type === "count") return `${String(details.count)} removed`;
	return undefined;
}

/** A row about one record: its name (the label written with the row). */
function named(entry: LogEntry, extra?: string): string | undefined {
	return joined(entry.label, extra);
}

/** A complete body: the module's bucket, then the row's own words. */
function part(
	entry: LogEntry,
	fields: Pick<Body, "icon" | "title"> &
		Partial<Pick<Body, "detail" | "muted" | "tone">>
): Body {
	return {
		kind: bucketOf(entry),
		...fields,
	};
}

/** A builder that words one row from its label alone. */
function labelled(icon: string, title: string): (entry: LogEntry) => Body {
	return (entry) => part(entry, { icon, title, detail: named(entry) });
}

/** A builder for a row whose words need no detail from the row. */
function plain(icon: string, title: string): (entry: LogEntry) => Body {
	return (entry) => part(entry, { icon, title });
}

/** A builder for an update: the label, then which fields changed. */
function updated(icon: string, title: string): (entry: LogEntry) => Body {
	return (entry) =>
		part(entry, {
			icon,
			title,
			detail: named(entry, fieldsOf(entry.details)),
		});
}

/** A builder for a move: the label, then from → to. */
function moved(icon: string, title: string): (entry: LogEntry) => Body {
	return (entry) =>
		part(entry, {
			icon,
			title,
			detail: named(entry, extraOf(entry.details)),
		});
}

/** A builder for a system job: its counts, which the row carries. */
function counted(icon: string, title: string): (entry: LogEntry) => Body {
	return (entry) =>
		part(entry, { icon, title, detail: extraOf(entry.details) });
}

/** A builder for a change to one setting: the label, then before → after. */
function changed(icon: string, title: string): (entry: LogEntry) => Body {
	return (entry) =>
		part(entry, { icon, title, detail: changeOf(entry.details) });
}

/** The door's reaction to the app, then the row's own detail. */
function doorDetailOf(details: ActivityDetails): string | undefined {
	if (details.type !== "door") return undefined;
	return joined(doorReactionText(details), details.detail);
}

/** A door the person unlocked or locked from the app. A row with no outcome
 *  says the result was not recorded rather than claiming one. A door that
 *  never reacted ("No response") keeps the warning tone. */
function doorAction(action: "unlock" | "lock"): (entry: LogEntry) => Body {
	return (entry) => {
		const details = entry.details;
		const isUnconfirmed =
			details.type === "door" && details.actuation === "unconfirmed";
		return part(entry, {
			icon: action === "lock" ? ICONS.lock : ICONS.unlock,
			title:
				entry.outcome === undefined
					? doorActionUnrecorded(action, entry.slot)
					: doorActionLabel(action, entry.slot, entry.outcome),
			detail: doorDetailOf(details),
			...(isUnconfirmed && { tone: "warning" as const }),
		});
	};
}

/** A door grant or revoke: its outcome, the reason it was written, and the
 *  locks it covers. */
function doorAccess(isGrant: boolean): (entry: LogEntry) => Body {
	return (entry) => {
		const details = entry.details;
		return part(entry, {
			icon: ICONS.door,
			title: doorAccessLabel(isGrant, entry.outcome),
			detail:
				details.type === "door"
					? joined(
							DOOR_TRIGGER_LABEL[details.trigger],
							...details.lockNames
						)
					: undefined,
		});
	};
}

/** A perk request's status change, worded as the request's new state. */
function perkRequestStatus(entry: LogEntry): Body {
	const details = entry.details;
	return part(entry, {
		icon: ICONS.perks,
		title:
			details.type === "perkRequest"
				? `${PERK_REQUEST_STATUS_LABELS[details.status]} request`
				: "Perk request updated",
		detail: named(entry),
	});
}

/** A chat suggestion's decision. The row names no founder, so neither does the copy. */
function chatDecision(title: string): (entry: LogEntry) => Body {
	return (entry) => {
		const details = entry.details;
		return part(entry, {
			icon: ICONS.chat,
			title,
			detail:
				details.type === "chat"
					? CHAT_KIND_LABEL[details.suggestionKind]
					: undefined,
		});
	};
}

const CHAT_KIND_LABEL: Record<
	Extract<ActivityDetails, { type: "chat" }>["suggestionKind"],
	string
> = {
	event: "Event",
	congrats: "Congrats",
	opinion: "Opinion",
};

/** The builder of each kind, typed over every `ActivityKind`: a new kind
 *  fails to compile until it has one. */
export const ENTRY_BODY_BY_KIND: Record<
	ActivityKind,
	(entry: LogEntry) => Body
> = {
	// people
	"person.transition": (entry) => {
		const details = entry.details;
		return part(entry, {
			icon: ICONS.transition,
			title:
				details.type === "transition"
					? eventLabel(details.event)
					: "Changed",
			detail:
				details.type === "transition"
					? stateLabel(details.to)
					: undefined,
		});
	},
	"person.field_edit": (entry) =>
		part(entry, {
			icon: ICONS.edit,
			title: `${fieldNameOf(entry.details)} changed`,
			detail: changeOf(entry.details),
			muted: true,
		}),
	"person.board_task": (entry) =>
		part(entry, {
			icon: ICONS.task,
			title: `Board task done — ${stepOf(entry.details)}`,
		}),
	"person.step": (entry) =>
		part(entry, {
			icon: ICONS.stepDone,
			title: `Completed ${stepLabel(stepOf(entry.details))}`,
		}),
	"person.email": (entry) =>
		part(entry, {
			icon: ICONS.email,
			title: `Email sent — ${emailLabel(templateOf(entry.details))}`,
		}),
	"person.merge": (entry) =>
		part(entry, {
			icon: ICONS.merged,
			title: "Merged a duplicate record",
			detail:
				entry.details.type === "merge" &&
				entry.details.droppedEmail !== undefined
					? `was ${entry.details.droppedEmail}`
					: undefined,
		}),
	"person.wifi_open": plain(ICONS.wifi, "Opened Wi-Fi"),
	"person.note_added": plain(ICONS.description, "Added a note"),
	"person.host_set": plain(ICONS.host, "Set the host"),
	"application.submitted": plain(
		ICONS.memberApplication,
		"Submitted an application"
	),
	"application.confirmed": plain(
		ICONS.memberApplication,
		"Confirmed an application"
	),
	"application.scored": changed(
		ICONS.memberApplication,
		"Application scored"
	),
	"agreement.signed": plain(ICONS.agreement, "Signed the agreement"),
	"visitor.registered": plain(ICONS.registered, "Registered a visitor"),
	"visitor.confirmed": plain(ICONS.stepDone, "Confirmed a visitor"),
	// door
	"door.unlock": doorAction("unlock"),
	"door.lock": doorAction("lock"),
	"door.grant": doorAccess(true),
	"door.revoke": doorAccess(false),
	"door.override": (entry) => {
		const details = entry.details;
		return part(entry, {
			icon: ICONS.door,
			title:
				details.type === "doorOverride"
					? doorEventLabel(details.state)
					: "Door override changed",
		});
	},
	// perks
	"perk.created": labelled(ICONS.perks, "Created a perk"),
	"perk.updated": updated(ICONS.perks, "Edited a perk"),
	"perk.deleted": labelled(ICONS.perks, "Deleted a perk"),
	"perkRequest.requested": labelled(ICONS.perks, "Requested a perk"),
	"perkRequest.status": perkRequestStatus,
	// events
	"event.created": labelled(ICONS.events, "Created an event"),
	"event.updated": updated(ICONS.events, "Edited an event"),
	"event.deleted": labelled(ICONS.events, "Deleted an event"),
	"event.checked_in": labelled(ICONS.stepDone, "Checked in to an event"),
	// inventory
	"inventory.category_created": labelled(ICONS.category, "Added a category"),
	"inventory.category_updated": updated(ICONS.category, "Edited a category"),
	"inventory.category_removed": labelled(
		ICONS.category,
		"Removed a category"
	),
	"inventory.item_type_created": labelled(
		ICONS.itemType,
		"Added an item type"
	),
	"inventory.item_type_updated": updated(
		ICONS.itemType,
		"Edited an item type"
	),
	"inventory.item_type_removed": labelled(
		ICONS.itemType,
		"Removed an item type"
	),
	"inventory.item_created": labelled(ICONS.inventory, "Added an item"),
	"inventory.item_updated": updated(ICONS.inventory, "Edited an item"),
	"inventory.item_removed": labelled(ICONS.inventory, "Removed an item"),
	// tasks
	"project.created": labelled(ICONS.project, "Created a project"),
	"project.updated": updated(ICONS.project, "Edited a project"),
	"project.removed": labelled(ICONS.project, "Removed a project"),
	"task.created": labelled(ICONS.task, "Created a task"),
	"task.updated": updated(ICONS.task, "Edited a task"),
	"task.removed": labelled(ICONS.task, "Removed a task"),
	// tv
	"tv.slide_created": labelled(ICONS.tv, "Created a TV slide"),
	"tv.slide_updated": updated(ICONS.tv, "Edited a TV slide"),
	"tv.slide_moved": moved(ICONS.tv, "Moved a TV slide"),
	"tv.slide_deleted": labelled(ICONS.tv, "Deleted a TV slide"),
	"tv.config_saved": plain(ICONS.tv, "Saved the TV rotation"),
	"tv.config_slide_added": plain(
		ICONS.tv,
		"Added a slide to the TV rotation"
	),
	"tv.config_slide_updated": updated(
		ICONS.tv,
		"Edited a slide in the TV rotation"
	),
	"tv.config_slide_moved": moved(
		ICONS.tv,
		"Moved a slide in the TV rotation"
	),
	"tv.config_slide_removed": plain(
		ICONS.tv,
		"Removed a slide from the TV rotation"
	),
	"tv.config_slides_reordered": plain(ICONS.tv, "Reordered the TV rotation"),
	"tv.pack_imported": plain(ICONS.tv, "Imported a TV pack"),
	"tv.transition_set": changed(ICONS.tv, "Set the TV transition"),
	"tv.device_paired": plain(ICONS.tv, "Paired a TV"),
	"tv.device_schedule_set": plain(ICONS.tv, "Set a TV schedule"),
	"tv.device_revoked": plain(ICONS.tv, "Revoked a TV"),
	"tv.device_deleted": plain(ICONS.tv, "Deleted a TV"),
	// space
	"wifi.updated": (entry) =>
		part(entry, {
			icon: ICONS.wifi,
			title: "Updated Wi-Fi",
			detail: fieldsOf(entry.details),
		}),
	// chat
	"chatSuggestion.approved": chatDecision("Approved a chat suggestion"),
	"chatSuggestion.rejected": chatDecision("Rejected a chat suggestion"),
	"chatSuggestion.done": chatDecision("Marked a chat suggestion done"),
	"chatSuggestion.deleted": chatDecision("Deleted a chat suggestion"),
	// cli
	"cli.login_approved": labelled(ICONS.settings, "Approved a CLI sign-in"),
	"cli.login_denied": labelled(ICONS.settings, "Denied a CLI sign-in"),
	"cli.signed_in": labelled(ICONS.settings, "Signed in a CLI"),
	"cli.session_revoked": labelled(ICONS.settings, "Ended a CLI session"),
	"cli.command_approved": labelled(ICONS.settings, "Approved CLI commands"),
	"cli.command_denied": labelled(ICONS.settings, "Denied CLI commands"),
	// system
	"system.retention": counted(ICONS.cleanup, "Cleaned up old entries"),
	"system.suggestions_received": counted(
		ICONS.chat,
		"Received chat suggestions"
	),
	"system.suggestions_purged": counted(
		ICONS.chat,
		"Purged old chat suggestions"
	),
	"system.prospects_purged": counted(ICONS.person, "Purged old applicants"),
};

/** The step a board task or onboarding step completed, as recorded. */
function stepOf(details: ActivityDetails): string {
	return details.type === "step" ? details.stepId : "a step";
}

/** The email template a person was sent, as recorded. */
function templateOf(details: ActivityDetails): string | undefined {
	return details.type === "email" ? details.template : undefined;
}

/** The actor's name as the row shows it, by the kind of actor the row holds. */
const ACTOR_NAME = {
	system: () => "System",
	// A person whose record is gone reads as "Someone", not as nothing.
	person: (entry: LogEntry) => entry.actorName ?? "Someone",
	unknown: (entry: LogEntry) => entry.actorName,
} satisfies Record<LogEntry["actor"], (entry: LogEntry) => string | undefined>;

/** The actor's name, or nothing for an actor kind this build does not know.
 *  A row written through the CLI says so after the name, with the machine's
 *  hostname when the row holds one. */
function actorOf(entry: LogEntry): string | undefined {
	const name = Object.hasOwn(ACTOR_NAME, entry.actor)
		? ACTOR_NAME[entry.actor](entry)
		: undefined;
	if (entry.via === undefined) return name;
	const via = VIA_LABEL[entry.via](entry.cliHostname);
	return name === undefined ? via : `${name} ${via}`;
}

/** The words a row says about the way it was written, by the way. */
const VIA_LABEL = {
	cli: (hostname: string | undefined) =>
		hostname === undefined ? "via CLI" : `via CLI (${hostname})`,
} satisfies Record<
	NonNullable<LogEntry["via"]>,
	(hostname: string | undefined) => string
>;

/** A detail with the subject's deletion noted after it. */
function deletedDetail(detail: string | undefined): string {
	return detail === undefined ? "(deleted)" : `${detail} (deleted)`;
}

/** The sheet a row opens. An entity subject links while it exists. A person
 *  row, with no entity, links to the person while the person exists (the row
 *  carries a name only then). */
function linkOf(entry: LogEntry): string | undefined {
	const subject = entry.subject;
	if (subject !== undefined)
		return subject.exists ? subjectHref(subject) : undefined;
	if (entry.personId === undefined || entry.personName === undefined)
		return undefined;
	return personHref(entry.personId);
}

/** Which view a row is drawn in. One person's "About" side already names that
 *  person, so only the other views lead a row's title with the name. */
export type EntryView = "about" | "other";

/** The row's title, led by the person the row is about (`Ada: Granted door
 *  access`). A migrated door row with no person keeps the address it was
 *  written under, so that address leads instead. On the person's own "About"
 *  side the title stands alone. */
function titleOf(entry: LogEntry, view: EntryView, title: string): string {
	if (view === "about") return title;
	const subject = entry.personName ?? entry.email;
	if (subject === undefined) return title;
	return `${subject}: ${title}`;
}

/** The timeline row for one activity row. A kind with no builder gets the
 *  unknown-kind fallback rather than an error. */
export function entryBody(
	entry: LogEntry,
	view: EntryView = "other"
): TimelineEntry {
	const build = Object.hasOwn(ENTRY_BODY_BY_KIND, entry.kind)
		? ENTRY_BODY_BY_KIND[entry.kind]
		: undefined;
	const body = build ? build(entry) : UNKNOWN_BODY;
	const subject = entry.subject;
	const isDeleted =
		body !== UNKNOWN_BODY && subject !== undefined && !subject.exists;
	return {
		...body,
		title: titleOf(entry, view, body.title),
		id: entry._id,
		at: entry.at,
		actor: actorOf(entry),
		href: linkOf(entry),
		...(isDeleted && { detail: deletedDetail(body.detail) }),
	};
}
