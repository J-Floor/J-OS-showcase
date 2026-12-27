/* oxlint-disable max-lines -- one builder per activity kind, in one object: the record type checks every kind is covered at compile time */
import type { TimelineEntry } from "@j-os/design-system";

import type { ActivityDetails } from "../../../convex/lib/activity/details.ts";
import type { ActivityKind } from "../../../convex/lib/activity/kinds.ts";
import type { LogEntry } from "../../../convex/lib/activity/read.ts";
import {
	emailLabel,
	fieldLabel,
	stateLabel,
	stepLabel,
} from "../../../convex/lib/activity/titles.ts";
import { JOB_REASON_LABEL } from "../../../convex/lib/jobNames.ts";
import { PERK_REQUEST_STATUS_LABELS } from "../../../convex/lib/perks.ts";
import { ICONS } from "../icons.ts";

import { DOOR_TRIGGER_LABEL, doorReactionText } from "./doorWording.ts";
import { bucketOf } from "./entryBucket.ts";
import { subjectHref, personHref } from "./logLinks.ts";
import { MODULE_LABEL } from "./moduleLabels.ts";

/** What a builder adds to a timeline row. `entryBody` adds the id, time,
 *  actor, link and the deleted-subject note, and the title, which the server
 *  words (`convex/lib/activity/titles.ts`). */
type Body = Omit<
	TimelineEntry,
	"id" | "at" | "actor" | "href" | "selected" | "title"
> & {
	/** The row's subject and detail belong to its sentence only: a row with
	 *  no sentence shows its title alone, which already names them. */
	isSentenceOnly?: true;
};

/** The row for a kind this build has no builder for (written by a newer one). */
const UNKNOWN_BODY: Body = {
	kind: "Other",
	icon: ICONS.help,
	detail: "Update the app to see this entry",
};

/** A value as a row shows it: "Empty" for no value, the stored text exactly
 *  as it is, and JSON for any other stored value. */
function valueText(value: unknown): string {
	const isNone = value === undefined || value === null || value === "";
	if (isNone) return "Empty";
	if (typeof value === "string") return value;
	return JSON.stringify(value);
}

/** A field edit's stored before and after, or undefined for a field off the
 *  allow-list (logged by name only: no values to show). */
function fieldValuesOf(
	details: ActivityDetails
): { before: unknown; after: unknown } | undefined {
	if (details.type !== "fieldEdit") return undefined;
	if (!("before" in details) && !("after" in details)) return undefined;
	return { before: details.before, after: details.after };
}

/** A field edit's before and after for the change strip, undefined for other
 *  details. */
function changeValuesOf(
	details: ActivityDetails
): { before: string; after: string } | undefined {
	const values = fieldValuesOf(details);
	if (values === undefined) return undefined;
	return {
		before: valueText(values.before),
		after: valueText(values.after),
	};
}

/** "before → after" for a setting change, undefined for other details. */
function changeOf(details: ActivityDetails): string | undefined {
	const values = fieldValuesOf(details);
	if (values === undefined) return undefined;
	return `${valueText(values.before)} → ${valueText(values.after)}`;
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
	fields: Pick<Body, "icon"> &
		Partial<
			Pick<
				Body,
				| "detail"
				| "muted"
				| "tone"
				| "verb"
				| "subject"
				| "change"
				| "isSentenceOnly"
			>
		> & {
			/** The verb is about the actor alone (no subject to name). */
			subjectless?: true;
		}
): Body {
	const { subjectless, ...rest } = fields;
	// A verb that names an object needs one: without it the row keeps its title.
	// A verb with no object is about the actor alone, so it is shown only when
	// the row names no other person (the title would name them).
	const isOtherNamed = entry.personName !== undefined && !isSelf(entry);
	const isVerbDropped =
		rest.verb !== undefined &&
		(rest.subject === undefined ? !subjectless || isOtherNamed : false);
	return {
		kind: bucketOf(entry),
		...rest,
		...(isVerbDropped && { verb: undefined }),
	};
}

/** A row whose title is a verb phrase about its actor, with no subject: the
 *  actor's name, then the verb. The detail, if any, follows. */
function doing(
	icon: string,
	verb: string,
	detailOf?: (entry: LogEntry) => string | undefined
): (entry: LogEntry) => Body {
	return (entry) =>
		part(entry, {
			icon,
			verb,
			subjectless: true,
			detail: detailOf?.(entry),
		});
}

/** A builder for a row whose words need no detail from the row. */
function plain(icon: string, verb: string): (entry: LogEntry) => Body {
	return doing(icon, verb);
}

/** The builders of a row about a record: the label, then the detail its
 *  `detailOf` takes from the row's details. With a `verb`, the row reads as a
 *  sentence: the actor, the verb, then the label as subject, with the detail
 *  after it. Without one, the label is the detail's lead. */
function withDetail(
	detailOf?: (details: ActivityDetails) => string | undefined
): (icon: string, verb?: string) => (entry: LogEntry) => Body {
	return (icon, verb) => (entry) => {
		const detail = detailOf?.(entry.details);
		return verb === undefined
			? part(entry, { icon, detail: named(entry, detail) })
			: part(entry, { icon, verb, subject: entry.label, detail });
	};
}

/** A row about a record, worded from its label alone. */
const labelled = withDetail();

/** An update: the label, then which fields changed. */
const updated = withDetail(fieldsOf);

/** A move: the label, then from → to. */
const moved = withDetail(extraOf);

/** A builder for a system job: its counts, which the row carries. */
function counted(icon: string, verb: string): (entry: LogEntry) => Body {
	return (entry) =>
		part(entry, {
			icon,
			verb,
			subjectless: true,
			detail: extraOf(entry.details),
		});
}

/** Why a job's run failed; undefined for a run that did not. */
function jobReasonOf(details: ActivityDetails): string | undefined {
	return details.type === "job" && details.reason !== undefined
		? JOB_REASON_LABEL[details.reason]
		: undefined;
}

/** A builder for a change to one setting: the label, then before → after. */
function changed(icon: string): (entry: LogEntry) => Body {
	return (entry) => part(entry, { icon, detail: changeOf(entry.details) });
}

/** The door's reaction to the app, then the row's own detail. */
function doorDetailOf(details: ActivityDetails): string | undefined {
	if (details.type !== "door") return undefined;
	return joined(doorReactionText(details), details.detail);
}

/** Each door outcome's claim that the action was done. Only a confirmed `ok`
 *  makes one, so only it gets a sentence. */
const DONE_BY_OUTCOME: Record<NonNullable<LogEntry["outcome"]>, boolean> = {
	ok: true,
	partial: false,
	failed: false,
	"dry-run": false,
	busy: false,
};

/** Whether a row's door outcome claims the action was done. */
function claimsDone(entry: LogEntry): boolean {
	return entry.outcome !== undefined && DONE_BY_OUTCOME[entry.outcome];
}

/** A door the person unlocked or locked from the app. A row with no outcome
 *  says the result was not recorded rather than claiming one. A door that
 *  never reacted ("No response") keeps the warning tone. */
function doorAction(action: "unlock" | "lock"): (entry: LogEntry) => Body {
	return (entry) => {
		const details = entry.details;
		const isUnconfirmed =
			details.type === "door" && details.actuation === "unconfirmed";
		// A sentence claims the door did it, so only a confirmed success gets one.
		const isOk = claimsDone(entry);
		return part(entry, {
			icon: action === "lock" ? ICONS.lock : ICONS.unlock,
			detail: doorDetailOf(details),
			...(isOk && {
				verb: action === "lock" ? "locked" : "unlocked",
				subject: entry.label,
			}),
			...(isUnconfirmed && { tone: "warning" as const }),
		});
	};
}

/** A door grant or revoke: its outcome, the reason it was written, and the
 *  locks it covers. */
function doorAccess(isGrant: boolean): (entry: LogEntry) => Body {
	return (entry) => {
		const details = entry.details;
		const isOk = claimsDone(entry);
		return part(entry, {
			icon: ICONS.door,
			...(isOk && {
				verb: isGrant
					? "granted door access to"
					: "revoked door access from",
				subject: entry.personName,
			}),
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

/** The verb of a perk request's new status, after the actor's name. The
 *  `requested` key is never written as a status row; it exists because the
 *  Record needs every status. */
const PERK_REQUEST_VERB: Record<
	keyof typeof PERK_REQUEST_STATUS_LABELS,
	string
> = {
	requested: "requested a perk for",
	contacted: "contacted",
	granted: "approved a perk for",
	declined: "declined a perk for",
};

/** A perk request's status change, worded as the request's new state. A
 *  contact names the perk in the detail, after "About". */
function perkRequestStatus(entry: LogEntry): Body {
	const details = entry.details;
	const status = details.type === "perkRequest" ? details.status : undefined;
	const perk = named(entry);
	return part(entry, {
		icon: ICONS.perks,
		detail:
			status === "contacted" && perk !== undefined
				? `About ${perk}`
				: perk,
		...(status !== undefined && {
			verb: PERK_REQUEST_VERB[status],
			subject: entry.personName,
		}),
	});
}

/** A builder for a row about a person: the person is the subject. */
function aboutPerson(
	icon: string,
	verb: string,
	detail?: (entry: LogEntry) => string | undefined
): (entry: LogEntry) => Body {
	return (entry) =>
		part(entry, {
			icon,
			verb,
			subject: entry.personName,
			detail: detail?.(entry),
		});
}

/** A chat suggestion's decision. The row names no founder, so neither does the copy. */
function chatDecision(verb: string): (entry: LogEntry) => Body {
	return (entry) => {
		const details = entry.details;
		return part(entry, {
			icon: ICONS.chat,
			verb,
			subjectless: true,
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
			detail:
				details.type === "transition"
					? stateLabel(details.to)
					: undefined,
		});
	},
	"person.field_edit": (entry) => {
		const details = entry.details;
		const field =
			details.type === "fieldEdit"
				? // oxlint-disable-next-line eslint/no-restricted-properties -- a mid-sentence word, lower-cased from the field's board name
					fieldLabel(details.field).toLowerCase()
				: undefined;
		return part(entry, {
			icon: ICONS.edit,
			change: changeValuesOf(details),
			...(field !== undefined &&
				(isSelf(entry)
					? {
							verb: "changed their",
							subject: field,
							isSentenceOnly: true,
						}
					: {
							verb: `changed the ${field} of`,
							subject: entry.personName,
						})),
			muted: true,
		});
	},
	"person.board_task": (entry) =>
		part(entry, {
			icon: ICONS.task,
			verb: "completed a board task for",
			subject: entry.personName,
			detail: stepLabel(stepOf(entry.details)),
			isSentenceOnly: true,
		}),
	"person.step": (entry) => {
		const step = stepLabel(stepOf(entry.details));
		return isSelf(entry)
			? part(entry, {
					icon: ICONS.stepDone,
					verb: "completed",
					subject: step,
					isSentenceOnly: true,
				})
			: part(entry, {
					icon: ICONS.stepDone,
					verb: "completed a step for",
					subject: entry.personName,
					detail: step,
					isSentenceOnly: true,
				});
	},
	"person.email": (entry) =>
		part(entry, {
			icon: ICONS.email,
			verb: "sent an email to",
			subject: entry.personName,
			detail: emailLabel(templateOf(entry.details)),
			isSentenceOnly: true,
		}),
	"person.merge": (entry) =>
		part(entry, {
			icon: ICONS.merged,
			verb: "merged a duplicate into",
			subject: entry.personName,
			detail:
				entry.details.type === "merge" &&
				entry.details.droppedEmail !== undefined
					? `was ${entry.details.droppedEmail}`
					: undefined,
		}),
	"person.wifi_open": plain(ICONS.wifi, "opened Wi-Fi"),
	"person.note_added": aboutPerson(ICONS.description, "added a note to"),
	"person.host_set": aboutPerson(ICONS.host, "set the host of"),
	"application.submitted": plain(
		ICONS.memberApplication,
		"submitted an application"
	),
	"application.confirmed": plain(
		ICONS.memberApplication,
		"confirmed their application"
	),
	"application.scored": changed(ICONS.memberApplication),
	"agreement.signed": plain(ICONS.agreement, "signed the agreement"),
	"visitor.registered": plain(ICONS.registered, "registered as a visitor"),
	"visitor.confirmed": plain(ICONS.stepDone, "confirmed their visit"),
	// door
	"door.unlock": doorAction("unlock"),
	"door.lock": doorAction("lock"),
	"door.grant": doorAccess(true),
	"door.revoke": doorAccess(false),
	"door.override": (entry) => part(entry, { icon: ICONS.door }),
	// perks
	"perk.created": labelled(ICONS.perks, "created perk"),
	"perk.updated": updated(ICONS.perks, "edited perk"),
	"perk.deleted": labelled(ICONS.perks, "deleted perk"),
	"perkRequest.requested": labelled(ICONS.perks, "requested perk"),
	"perkRequest.status": perkRequestStatus,
	// events
	"event.created": labelled(ICONS.events, "created event"),
	"event.updated": updated(ICONS.events, "edited event"),
	"event.deleted": labelled(ICONS.events, "deleted event"),
	"event.checked_in": labelled(ICONS.stepDone, "checked in to"),
	// inventory
	"inventory.category_created": labelled(ICONS.category, "created category"),
	"inventory.category_updated": updated(ICONS.category, "edited category"),
	"inventory.category_removed": labelled(ICONS.category, "removed category"),
	"inventory.item_type_created": labelled(
		ICONS.itemType,
		"created item type"
	),
	"inventory.item_type_updated": updated(ICONS.itemType, "edited item type"),
	"inventory.item_type_removed": labelled(
		ICONS.itemType,
		"removed item type"
	),
	"inventory.item_created": labelled(ICONS.inventory, "created item"),
	"inventory.item_updated": updated(ICONS.inventory, "edited item"),
	"inventory.item_removed": labelled(ICONS.inventory, "removed item"),
	// tasks
	"project.created": labelled(ICONS.project, "created project"),
	"project.updated": updated(ICONS.project, "edited project"),
	"project.removed": labelled(ICONS.project, "removed project"),
	"task.created": labelled(ICONS.task, "created task"),
	"task.updated": updated(ICONS.task, "edited task"),
	"task.removed": labelled(ICONS.task, "removed task"),
	// tv
	"tv.slide_created": labelled(ICONS.tv, "created TV slide"),
	"tv.slide_updated": updated(ICONS.tv, "edited TV slide"),
	"tv.slide_moved": moved(ICONS.tv, "moved TV slide"),
	"tv.slide_deleted": labelled(ICONS.tv, "deleted TV slide"),
	"tv.config_saved": plain(ICONS.tv, "saved the TV rotation"),
	"tv.config_slide_added": plain(
		ICONS.tv,
		"added a slide to the TV rotation"
	),
	"tv.config_slide_updated": doing(
		ICONS.tv,
		"edited a slide in the TV rotation",
		(entry) => named(entry, fieldsOf(entry.details))
	),
	"tv.config_slide_moved": doing(
		ICONS.tv,
		"moved a slide in the TV rotation",
		(entry) => named(entry, extraOf(entry.details))
	),
	"tv.config_slide_removed": plain(
		ICONS.tv,
		"removed a slide from the TV rotation"
	),
	"tv.config_slides_reordered": plain(ICONS.tv, "reordered the TV rotation"),
	"tv.pack_imported": plain(ICONS.tv, "imported a TV pack"),
	"tv.transition_set": (entry) =>
		part(entry, {
			icon: ICONS.tv,
			verb: "set the TV transition",
			subjectless: true,
			change: changeValuesOf(entry.details),
		}),
	"tv.device_paired": plain(ICONS.tv, "paired a TV"),
	"tv.device_schedule_set": plain(ICONS.tv, "set a TV schedule"),
	"tv.device_revoked": plain(ICONS.tv, "revoked a TV"),
	"tv.device_deleted": plain(ICONS.tv, "deleted a TV"),
	// space
	"wifi.updated": (entry) =>
		part(entry, {
			icon: ICONS.wifi,
			verb: "changed the",
			subject: fieldsOf(entry.details),
		}),
	// chat
	"chatSuggestion.approved": chatDecision("approved a chat suggestion"),
	"chatSuggestion.rejected": chatDecision("rejected a chat suggestion"),
	"chatSuggestion.done": chatDecision("marked a chat suggestion done"),
	"chatSuggestion.deleted": chatDecision("deleted a chat suggestion"),
	// cli
	"cli.login_approved": doing(
		ICONS.settings,
		"approved a CLI sign-in",
		named
	),
	"cli.login_denied": doing(ICONS.settings, "denied a CLI sign-in", named),
	"cli.signed_in": doing(ICONS.settings, "signed in a CLI", named),
	"cli.session_revoked": doing(ICONS.settings, "ended a CLI session", named),
	"cli.command_approved": doing(
		ICONS.settings,
		"approved CLI commands",
		named
	),
	"cli.command_denied": doing(ICONS.settings, "denied CLI commands", named),
	// system
	"system.job_run": (entry) =>
		part(entry, {
			icon: ICONS.settings,
			detail: jobReasonOf(entry.details),
		}),
	"system.retention": counted(ICONS.cleanup, "cleaned up old entries"),
	"system.suggestions_received": counted(
		ICONS.chat,
		"received chat suggestions"
	),
	"system.suggestions_purged": counted(
		ICONS.chat,
		"purged old chat suggestions"
	),
	"system.prospects_purged": counted(ICONS.person, "purged old applicants"),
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

/** Whether the person wrote the row about themself: the actor is the person. */
function isSelf(entry: LogEntry): boolean {
	return entry.actorId !== undefined && entry.actorId === entry.personId;
}

/** The actor's name alone, or nothing for an actor kind this build does not
 *  know. */
function actorNameOf(entry: LogEntry): string | undefined {
	return Object.hasOwn(ACTOR_NAME, entry.actor)
		? ACTOR_NAME[entry.actor](entry)
		: undefined;
}

/** The way a row was written, as a noun: "CLI", with the machine's hostname
 *  when the row holds one. */
const VIA_NOUN = {
	cli: (hostname: string | undefined) =>
		hostname === undefined ? "CLI" : `CLI (${hostname})`,
} satisfies Record<
	NonNullable<LogEntry["via"]>,
	(hostname: string | undefined) => string
>;

function viaNounOf(entry: LogEntry): string | undefined {
	return entry.via === undefined
		? undefined
		: VIA_NOUN[entry.via](entry.cliHostname);
}

/** The actor's name, with the way it was written after it. Used by a row with
 *  no sentence; a sentence keeps the bare name and says the way in its detail. */
function actorOf(entry: LogEntry): string | undefined {
	const name = actorNameOf(entry);
	const via = viaNounOf(entry);
	if (via === undefined) return name;
	return name === undefined ? `via ${via}` : `${name} via ${via}`;
}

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

/** The detail, unless it is only the CLI host name: the actor's "Via CLI
 *  (host)" already says the host. */
function detailWithoutHost(
	entry: LogEntry,
	detail: string | undefined
): string | undefined {
	const isHostRepeated =
		entry.via !== undefined &&
		entry.cliHostname !== undefined &&
		detail === entry.cliHostname;
	return isHostRepeated ? undefined : detail;
}

/** The actor, verb, subject and detail of a row. A sentence needs an actor
 *  name and a verb; a subject is optional. Without one the row shows its title, and its
 *  subject leads the detail, unless the subject is the person the title
 *  already leads with. A `isSentenceOnly` row shows no subject or detail then.
 *  The CLI's way goes after the name in a row with no sentence, and at the
 *  start of the detail in one. */
function sentenceParts(
	entry: LogEntry,
	fields: Body,
	isSentenceOnly: boolean
): Pick<TimelineEntry, "actor" | "verb" | "subject" | "detail"> {
	const actorName = actorNameOf(entry);
	if (actorName === undefined || fields.verb === undefined) {
		const leads =
			fields.subject === entry.personName ? undefined : fields.subject;
		return {
			actor: actorOf(entry),
			verb: undefined,
			subject: undefined,
			detail: isSentenceOnly
				? undefined
				: joined(leads, detailWithoutHost(entry, fields.detail)),
		};
	}
	const via = viaNounOf(entry);
	return {
		actor: actorName,
		verb: fields.verb,
		subject: fields.subject,
		detail: joined(
			via === undefined ? undefined : `Via ${via}`,
			detailWithoutHost(entry, fields.detail)
		),
	};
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
	const built = build ? build(entry) : UNKNOWN_BODY;
	const { isSentenceOnly, ...body } = built;
	const subject = entry.subject;
	const isDeleted =
		built !== UNKNOWN_BODY && subject !== undefined && !subject.exists;
	const parts = sentenceParts(entry, body, isSentenceOnly === true);
	const title = titleOf(entry, view, entry.title);
	// A row with no sentence whose title already leads with the actor's name
	// does not repeat it in the meta line.
	const isLeadingWithActor =
		parts.verb === undefined &&
		parts.actor !== undefined &&
		title.startsWith(`${parts.actor}: `);
	return {
		...body,
		title,
		id: entry._id,
		at: entry.at,
		...parts,
		actor: isLeadingWithActor ? undefined : parts.actor,
		detail: isDeleted ? deletedDetail(parts.detail) : parts.detail,
		feature: MODULE_LABEL[entry.module],
		href: linkOf(entry),
	};
}
