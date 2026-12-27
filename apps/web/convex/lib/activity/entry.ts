import type { Infer } from "convex/values";

import type { Id, TableNames } from "../../_generated/dataModel";
import schema from "../../schema.ts";

import type { ActivityDetails, doorLogOutcome, lockSlot } from "./details.ts";
import type { ActivityKind } from "./kinds.ts";

/** A subject table. People are never an entity: they go in `personId`, so
 *  merge and erasure (which read `v.id("people")` fields) see them. */
export type EntityTable = Exclude<TableNames, "people">;

/** An `entity` or `related` value, `"<table>:<id>"`. Branded so only
 *  `entityKey` produces one: a raw string does not compile. */
export type EntityKey<Name extends EntityTable = EntityTable> =
	`${Name}:${string}` & { readonly __entityKey: true };

export function entityKey<Name extends EntityTable>(
	table: Name,
	id: string
): EntityKey<Name> {
	return `${table}:${id}` as EntityKey<Name>;
}

const TABLE_NAMES: ReadonlySet<string> = new Set(Object.keys(schema.tables));

/** Splits a stored key back into its table and id. Null for a people key,
 *  for a prefix that is not a table, and for a key with no id. */
export function subjectOf(
	key: string
): { table: EntityTable; id: string } | null {
	const split = key.indexOf(":");
	if (split <= 0) return null;
	const table = key.slice(0, split);
	const id = key.slice(split + 1);
	if (table === "people" || !TABLE_NAMES.has(table) || id === "") return null;
	return { table: table as EntityTable, id };
}

type DetailsOf<Type extends ActivityDetails["type"]> = Extract<
	ActivityDetails,
	{ type: Type }
>;

/** Which details shape each kind carries. A kind missing here fails to
 *  compile in `ActivityEntry`. */
type DetailsByKind = {
	"person.transition": DetailsOf<"transition">;
	"person.field_edit": DetailsOf<"fieldEdit">;
	"person.board_task": DetailsOf<"step">;
	"person.step": DetailsOf<"step">;
	"person.email": DetailsOf<"email">;
	"person.merge": DetailsOf<"merge">;
	"person.wifi_open": DetailsOf<"none">;
	"person.note_added": DetailsOf<"none">;
	"person.host_set": DetailsOf<"none">;
	"application.submitted": DetailsOf<"none">;
	"application.confirmed": DetailsOf<"none">;
	"application.scored": DetailsOf<"fieldEdit">;
	"agreement.signed": DetailsOf<"none">;
	"visitor.registered": DetailsOf<"none">;
	"visitor.confirmed": DetailsOf<"none">;
	"door.unlock": DetailsOf<"door">;
	"door.lock": DetailsOf<"door">;
	"door.grant": DetailsOf<"door">;
	"door.revoke": DetailsOf<"door">;
	"door.override": DetailsOf<"doorOverride">;
	"perk.created": DetailsOf<"none">;
	"perk.updated": DetailsOf<"fieldEdit"> | DetailsOf<"fields">;
	"perk.deleted": DetailsOf<"none">;
	"perkRequest.requested": DetailsOf<"perkRequest">;
	"perkRequest.status": DetailsOf<"perkRequest">;
	"event.created": DetailsOf<"none">;
	"event.updated": DetailsOf<"fieldEdit"> | DetailsOf<"fields">;
	"event.deleted": DetailsOf<"none">;
	"event.checked_in": DetailsOf<"none">;
	"inventory.category_created": DetailsOf<"none">;
	"inventory.category_updated": DetailsOf<"fieldEdit"> | DetailsOf<"fields">;
	"inventory.category_removed": DetailsOf<"none">;
	"inventory.item_type_created": DetailsOf<"none">;
	"inventory.item_type_updated": DetailsOf<"fieldEdit"> | DetailsOf<"fields">;
	"inventory.item_type_removed": DetailsOf<"none">;
	"inventory.item_created": DetailsOf<"none">;
	"inventory.item_updated": DetailsOf<"fieldEdit"> | DetailsOf<"fields">;
	"inventory.item_removed": DetailsOf<"none">;
	"project.created": DetailsOf<"none">;
	"project.updated": DetailsOf<"fieldEdit"> | DetailsOf<"fields">;
	"project.removed": DetailsOf<"none">;
	"task.created": DetailsOf<"none">;
	"task.updated": DetailsOf<"fieldEdit"> | DetailsOf<"fields">;
	"task.removed": DetailsOf<"none">;
	"tv.slide_created": DetailsOf<"none">;
	"tv.slide_updated": DetailsOf<"fields">;
	"tv.slide_moved": DetailsOf<"move">;
	"tv.slide_deleted": DetailsOf<"none">;
	"tv.config_saved": DetailsOf<"none">;
	"tv.config_slide_added": DetailsOf<"none">;
	"tv.config_slide_updated": DetailsOf<"fields">;
	"tv.config_slide_moved": DetailsOf<"move">;
	"tv.config_slide_removed": DetailsOf<"none">;
	"tv.config_slides_reordered": DetailsOf<"none">;
	"tv.pack_imported": DetailsOf<"none">;
	"tv.transition_set": DetailsOf<"fieldEdit">;
	"tv.device_paired": DetailsOf<"none">;
	"tv.device_schedule_set": DetailsOf<"none">;
	"tv.device_revoked": DetailsOf<"none">;
	"tv.device_deleted": DetailsOf<"none">;
	"wifi.updated": DetailsOf<"fields">;
	"chatSuggestion.approved": DetailsOf<"chat">;
	"chatSuggestion.rejected": DetailsOf<"chat">;
	"chatSuggestion.done": DetailsOf<"chat">;
	"chatSuggestion.deleted": DetailsOf<"chat">;
	"cli.login_approved": DetailsOf<"none">;
	"cli.login_denied": DetailsOf<"none">;
	"cli.signed_in": DetailsOf<"none">;
	"cli.session_revoked": DetailsOf<"none">;
	"cli.command_approved": DetailsOf<"none">;
	"cli.command_denied": DetailsOf<"none">;
	"system.job_run": DetailsOf<"job">;
	"system.retention": DetailsOf<"count">;
	"system.suggestions_received": DetailsOf<"count">;
	"system.suggestions_purged": DetailsOf<"count">;
	"system.prospects_purged": DetailsOf<"count">;
};

/** Kinds missing from `DetailsByKind`, or keys it has that no kind has.
 *  `DetailsKeyCheck` is `true` only when the two sets match exactly. */
export type DetailsKeyCheck = [
	Exclude<ActivityKind, keyof DetailsByKind>,
	Exclude<keyof DetailsByKind, ActivityKind>,
] extends [never, never]
	? true
	: false;

type Common = {
	/** Defaults to `Date.now()`. Migrated rows pass their own. */
	at?: number;
	personId?: Id<"people">;
	entity?: EntityKey;
	related?: EntityKey;
	label?: string;
	slot?: Infer<typeof lockSlot>;
	outcome?: Infer<typeof doorLogOutcome>;
	email?: string;
};

/** A person acted. The actor is required: an entry must name one. */
type ByActor = { actorId: Id<"people">; system?: never; migrated?: never };
/** A cron, the chat bot or another job acted. */
type BySystem = { system: true; actorId?: never; migrated?: never };
/** A migrated row whose actor is not known (`actorId` set when it is). */
type ByMigrated = { migrated: true; actorId?: Id<"people">; system?: never };

export type ActivityEntry = {
	[Kind in ActivityKind]: Common &
		(ByActor | BySystem | ByMigrated) & {
			kind: Kind;
			details: DetailsByKind[Kind];
		};
}[ActivityKind];
