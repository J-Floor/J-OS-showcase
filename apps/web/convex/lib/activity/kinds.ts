import { v, type Infer } from "convex/values";

/** Every kind the log holds. Adding one is safe on deploy; removing one is
 *  not while rows carry it. The renderer has a builder per kind. */
export const activityKind = v.union(
	// people
	v.literal("person.transition"),
	v.literal("person.field_edit"),
	v.literal("person.board_task"),
	v.literal("person.step"),
	v.literal("person.email"),
	v.literal("person.merge"),
	v.literal("person.wifi_open"),
	v.literal("person.note_added"),
	v.literal("person.host_set"),
	v.literal("application.submitted"),
	v.literal("application.confirmed"),
	v.literal("application.scored"),
	v.literal("agreement.signed"),
	v.literal("visitor.registered"),
	v.literal("visitor.confirmed"),
	// door
	v.literal("door.unlock"),
	v.literal("door.lock"),
	v.literal("door.grant"),
	v.literal("door.revoke"),
	v.literal("door.override"),
	// perks
	v.literal("perk.created"),
	v.literal("perk.updated"),
	v.literal("perk.deleted"),
	v.literal("perkRequest.requested"),
	v.literal("perkRequest.status"),
	// events
	v.literal("event.created"),
	v.literal("event.updated"),
	v.literal("event.deleted"),
	v.literal("event.checked_in"),
	// inventory
	v.literal("inventory.category_created"),
	v.literal("inventory.category_updated"),
	v.literal("inventory.category_removed"),
	v.literal("inventory.item_type_created"),
	v.literal("inventory.item_type_updated"),
	v.literal("inventory.item_type_removed"),
	v.literal("inventory.item_created"),
	v.literal("inventory.item_updated"),
	v.literal("inventory.item_removed"),
	// tasks
	v.literal("project.created"),
	v.literal("project.updated"),
	v.literal("project.removed"),
	v.literal("task.created"),
	v.literal("task.updated"),
	v.literal("task.removed"),
	// tv
	v.literal("tv.slide_created"),
	v.literal("tv.slide_updated"),
	v.literal("tv.slide_moved"),
	v.literal("tv.slide_deleted"),
	v.literal("tv.config_saved"),
	v.literal("tv.config_slide_added"),
	v.literal("tv.config_slide_updated"),
	v.literal("tv.config_slide_moved"),
	v.literal("tv.config_slide_removed"),
	v.literal("tv.config_slides_reordered"),
	v.literal("tv.pack_imported"),
	v.literal("tv.transition_set"),
	v.literal("tv.device_paired"),
	v.literal("tv.device_schedule_set"),
	v.literal("tv.device_revoked"),
	v.literal("tv.device_deleted"),
	// space
	v.literal("wifi.updated"),
	// chat
	v.literal("chatSuggestion.approved"),
	v.literal("chatSuggestion.rejected"),
	v.literal("chatSuggestion.done"),
	v.literal("chatSuggestion.deleted"),
	// cli
	v.literal("cli.login_approved"),
	v.literal("cli.login_denied"),
	v.literal("cli.signed_in"),
	v.literal("cli.session_revoked"),
	v.literal("cli.command_approved"),
	v.literal("cli.command_denied"),
	// system
	v.literal("system.job_run"),
	v.literal("system.retention"),
	v.literal("system.suggestions_received"),
	v.literal("system.suggestions_purged"),
	v.literal("system.prospects_purged")
);
export type ActivityKind = Infer<typeof activityKind>;

export const activityModule = v.union(
	v.literal("people"),
	v.literal("door"),
	v.literal("perks"),
	v.literal("events"),
	v.literal("inventory"),
	v.literal("tasks"),
	v.literal("tv"),
	v.literal("space"),
	v.literal("chat"),
	v.literal("cli"),
	v.literal("system")
);
export type ActivityModule = Infer<typeof activityModule>;

export const activityPage = v.union(
	v.literal("community"),
	v.literal("space"),
	v.literal("events"),
	v.literal("perks"),
	v.literal("inventory"),
	v.literal("tasks"),
	v.literal("system")
);
export type ActivityPage = Infer<typeof activityPage>;

/** The app page each module's rows belong to: the log's segment. Typed by
 *  every module, so a module without a page fails to compile. */
export const PAGE_OF: Record<ActivityModule, ActivityPage> = {
	people: "community",
	chat: "community",
	door: "space",
	space: "space",
	tv: "space",
	events: "events",
	perks: "perks",
	inventory: "inventory",
	tasks: "tasks",
	cli: "system",
	system: "system",
};

/** Whether a module and a page can be paired: a module belongs to one page,
 *  so a pair that disagrees names no rows. An absent side always agrees. */
export function pageAgrees(
	module: ActivityModule | undefined,
	page: ActivityPage | undefined
): boolean {
	return (
		module === undefined || page === undefined || PAGE_OF[module] === page
	);
}

export const ACTIVITY_PAGES: readonly ActivityPage[] = Object.freeze(
	activityPage.members.map((member) => member.value)
);

/** The area of a kind: the part before its dot. */
type AreaOf<Kind extends string> = Kind extends `${infer Area}.${string}`
	? Area
	: never;
type Area = AreaOf<ActivityKind>;

/** access: 12 months (privacy notice §7). system: 90 days. audit: kept. */
export type RetentionClass = "access" | "system" | "audit";

/** Typed by every area, so a kind whose area is missing fails to compile. */
const AREA_MODULE: Record<Area, ActivityModule> = {
	person: "people",
	application: "people",
	agreement: "people",
	visitor: "people",
	door: "door",
	perk: "perks",
	perkRequest: "perks",
	event: "events",
	inventory: "inventory",
	project: "tasks",
	task: "tasks",
	tv: "tv",
	wifi: "space",
	chatSuggestion: "chat",
	cli: "cli",
	system: "system",
};

function areaOf(kind: ActivityKind): Area {
	return kind.slice(0, kind.indexOf(".")) as Area;
}

const KINDS: ActivityKind[] = activityKind.members.map(
	(member) => member.value
);

export const ACTIVITY_MODULES: readonly ActivityModule[] = Object.freeze(
	activityModule.members.map((member) => member.value)
);

/** A page's modules, in `PAGE_OF`'s key order (the owner's canvas order, e.g.
 *  Space: Door, Wi-Fi, TV): the chips under its segment. */
export function modulesOf(page: ActivityPage): ActivityModule[] {
	return (Object.keys(PAGE_OF) as ActivityModule[]).filter(
		(module) => PAGE_OF[module] === page
	);
}

export const MODULE_OF = Object.fromEntries(
	KINDS.map((kind) => [kind, AREA_MODULE[areaOf(kind)]])
) as Record<ActivityKind, ActivityModule>;

function retentionOf(kind: ActivityKind): RetentionClass {
	if (areaOf(kind) === "door" || kind === "person.wifi_open") return "access";
	if (areaOf(kind) === "system") return "system";
	return "audit";
}

export const RETENTION_OF = Object.fromEntries(
	KINDS.map((kind) => [kind, retentionOf(kind)])
) as Record<ActivityKind, RetentionClass>;

/** The kinds of one retention class, for the retention crons. */
export function kindsOf(retention: RetentionClass): ActivityKind[] {
	return KINDS.filter((kind) => RETENTION_OF[kind] === retention);
}
