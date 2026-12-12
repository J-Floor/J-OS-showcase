import type { Infer } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import { doorOverride } from "../../schema.ts";
import { PERK_REQUEST_STATUSES } from "../perks.ts";

import type { ActivityDetails } from "./details.ts";
import { DOOR_KIND, keptDoorDetail } from "./doorDetail.ts";
import { type ActivityEntry, entityKey } from "./entry.ts";
import { FIELD_ALLOW_LIST, isScalar } from "./fieldEdits.ts";

export type Mapped =
	| { ok: true; entry: ActivityEntry }
	| { ok: false; reason: string };

type DoorOverride = Infer<typeof doorOverride>;
type DoorDetails = Extract<ActivityDetails, { type: "door" }>;
type PersonEvent = Doc<"personEvents">;
type Common = ReturnType<typeof baseOf>;
/** The perk a `perk` row names, resolved by the caller. `valid`: its id is a
 *  real `perks` id. `title`: the perk's title, when the perk still exists. */
export type PerkContext = { valid: boolean; title: string | undefined };
type PersonEventMapper = (
	row: PersonEvent,
	common: Common,
	perk: PerkContext | undefined
) => Mapped;

const OVERRIDE_STATES = doorOverride.members.map<DoorOverride>(
	(member) => member.value
);

const ALLOWED_PEOPLE_FIELDS: readonly string[] = FIELD_ALLOW_LIST.people;

function fail(reason: string): Mapped {
	return { ok: false, reason };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

/** The perk id an old `perk` row carries in `meta`. */
export function perkIdOf(meta: unknown): string | undefined {
	if (!isRecord(meta) || typeof meta.perkId !== "string") return undefined;
	return meta.perkId;
}

function templateOf(meta: unknown): string | undefined {
	if (typeof meta === "string") return meta;
	if (isRecord(meta) && typeof meta.template === "string")
		return meta.template;
	return undefined;
}

function stepIdOf(meta: unknown): string | undefined {
	if (typeof meta === "string" || typeof meta === "number")
		return String(meta);
	return undefined;
}

/** Old `personEvents` rows have no actor branch of their own: each maps to
 *  the migrated branch, keeping `actorId` when the old row had one. */
function baseOf(row: PersonEvent) {
	return {
		at: row.at,
		migrated: true as const,
		personId: row.personId,
		...(row.actorId !== undefined && { actorId: row.actorId }),
	};
}

/** Scalars only, and only for an allow-listed person field. */
function editValues(field: string, before: unknown, after: unknown) {
	if (!ALLOWED_PEOPLE_FIELDS.includes(field)) return {};
	return {
		...(isScalar(before) && { before }),
		...(isScalar(after) && { after }),
	};
}

function mapTransition(row: PersonEvent, common: Common): Mapped {
	if (row.event === undefined) return fail("transition has no event");
	return {
		ok: true,
		entry: {
			...common,
			kind: "person.transition",
			details: {
				type: "transition",
				event: row.event,
				...(row.from !== undefined && { from: row.from }),
				...(row.to !== undefined && { to: row.to }),
			},
		},
	};
}

function mapFieldEdit(row: PersonEvent, common: Common): Mapped {
	if (row.field === undefined) return fail("field_edit has no field");
	return {
		ok: true,
		entry: {
			...common,
			kind: "person.field_edit",
			details: {
				type: "fieldEdit",
				field: row.field,
				...editValues(row.field, row.before, row.after),
			},
		},
	};
}

function mapStep(
	row: PersonEvent,
	common: Common,
	kind: "person.board_task" | "person.step"
): Mapped {
	const stepId = stepIdOf(row.meta);
	if (stepId === undefined) return fail(`${row.kind} meta is not an id`);
	return {
		ok: true,
		entry: { ...common, kind, details: { type: "step", stepId } },
	};
}

function mapDoor(row: PersonEvent, common: Common): Mapped {
	const state = OVERRIDE_STATES.find((value) => value === row.after);
	if (state === undefined)
		return fail(`door override ${String(row.after)} is not a state`);
	return {
		ok: true,
		entry: {
			...common,
			kind: "door.override",
			details: { type: "doorOverride", state },
		},
	};
}

function mapEmail(row: PersonEvent, common: Common): Mapped {
	const template = templateOf(row.meta);
	if (template === undefined) return fail("email has no template");
	return {
		ok: true,
		entry: {
			...common,
			kind: "person.email",
			details: { type: "email", template },
		},
	};
}

function mapWifi(_row: PersonEvent, common: Common): Mapped {
	return {
		ok: true,
		entry: {
			...common,
			kind: "person.wifi_open",
			details: { type: "none" },
		},
	};
}

function mapMerge(row: PersonEvent, common: Common): Mapped {
	if (row.meta !== undefined && !isRecord(row.meta))
		return fail("merge meta is not an object");
	const droppedEmail = isRecord(row.meta) ? row.meta.droppedEmail : undefined;
	return {
		ok: true,
		entry: {
			...common,
			kind: "person.merge",
			details: {
				type: "merge",
				...(typeof droppedEmail === "string" && { droppedEmail }),
			},
		},
	};
}

function mapPerk(
	row: PersonEvent,
	common: Common,
	perk: PerkContext | undefined
): Mapped {
	if (row.perkRequestId === undefined) return fail("perk has no request id");
	const perkId = perkIdOf(row.meta);
	if (perkId === undefined || perk === undefined)
		return fail("perk meta has no perkId");
	if (!perk.valid) return fail("perk perkId is not a perks id");
	const status = PERK_REQUEST_STATUSES.find((value) => value === row.event);
	if (status === undefined)
		return fail(`perk event ${String(row.event)} is not a request status`);
	const references = {
		...common,
		entity: entityKey("perkRequests", row.perkRequestId),
		related: entityKey("perks", perkId),
		...(perk.title !== undefined && { label: perk.title }),
		details: { type: "perkRequest" as const, status },
	};
	if (status === "requested")
		return {
			ok: true,
			entry: { ...references, kind: "perkRequest.requested" },
		};
	return { ok: true, entry: { ...references, kind: "perkRequest.status" } };
}

const PERSON_EVENT_MAPPERS: Record<PersonEvent["kind"], PersonEventMapper> = {
	transition: mapTransition,
	field_edit: mapFieldEdit,
	board_task: (row, common) => mapStep(row, common, "person.board_task"),
	step: (row, common) => mapStep(row, common, "person.step"),
	door: mapDoor,
	email: mapEmail,
	wifi: mapWifi,
	merge: mapMerge,
	perk: mapPerk,
};

/** Maps one old `personEvents` row. `perk` is resolved by the caller from the
 *  row's `meta.perkId`; only `perk` rows read it. */
export function fromPersonEvent(row: PersonEvent, perk?: PerkContext): Mapped {
	const mapper: PersonEventMapper | undefined = Object.hasOwn(
		PERSON_EVENT_MAPPERS,
		row.kind
	)
		? PERSON_EVENT_MAPPERS[row.kind]
		: undefined;
	if (mapper === undefined) return fail(`unknown kind ${row.kind}`);
	return mapper(row, baseOf(row), perk);
}

function doorDetails(row: Doc<"doorLog">): DoorDetails {
	const detail = keptDoorDetail(row.trigger, row.detail);
	return {
		type: "door",
		trigger: row.trigger,
		lockNames: row.lockNames,
		...(detail !== undefined && { detail }),
		...(row.durationMs !== undefined && { durationMs: row.durationMs }),
		...(row.actuation !== undefined && { actuation: row.actuation }),
		...(row.requestedAt !== undefined && { requestedAt: row.requestedAt }),
		...(row.actuatedAt !== undefined && { actuatedAt: row.actuatedAt }),
	};
}

/** Maps one old `doorLog` row. `personIdForEmail` is the person holding the
 *  row's email, when the row has no `personId`; the caller looks it up. The
 *  email is kept only when no person resolves. */
export function fromDoorLog(
	row: Doc<"doorLog">,
	personIdForEmail?: Id<"people">
): Mapped {
	const personId = row.personId ?? personIdForEmail;
	const common = {
		at: row.at,
		...(row.lockNames.length > 0 && { label: row.lockNames.join(", ") }),
		kind: DOOR_KIND[row.operation],
		...(personId !== undefined && { personId }),
		...(personId === undefined && { email: row.email }),
		...(row.slot !== undefined && { slot: row.slot }),
		outcome: row.outcome,
		details: doorDetails(row),
	};
	// No actor: a job wrote the row (the nightly sweep, a lifecycle effect).
	if (row.actorId === undefined)
		return { ok: true, entry: { ...common, system: true } };
	return {
		ok: true,
		entry: { ...common, migrated: true, actorId: row.actorId },
	};
}
