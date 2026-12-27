import { describe, expect, it } from "vitest";

import {
	ACTIVITY_MODULES,
	MODULE_OF,
	activityKind,
} from "../../../convex/lib/activity/kinds.ts";
import type { LogEntry } from "../../../convex/lib/activity/read.ts";
import { titleOf } from "../../../convex/lib/activity/titles.ts";
import { stepLabel } from "../../../convex/lib/activity/titles.ts";
import { ICONS } from "../icons.ts";

import { ENTRY_BODY_BY_KIND, entryBody } from "./entryBody.ts";
import { MODULE_LABEL } from "./moduleLabels.ts";

const AT = 1_800_000_000_000;

function row(over: Record<string, unknown>): LogEntry {
	const fields = {
		_id: "row1",
		_creationTime: AT,
		at: AT,
		kind: "perk.created",
		module: "perks",
		actor: "person",
		actorName: "Ada Lovelace",
		details: { type: "none" },
		...over,
	};
	// The server writes each row's title; the fixture takes the same title the server gives it.
	return {
		...fields,
		title: titleOf(fields as Parameters<typeof titleOf>[0]),
	} as unknown as LogEntry;
}

function grantEntry(outcome: string | undefined) {
	return entryBody(
		row({
			kind: "door.grant",
			module: "door",
			outcome,
			details: {
				type: "door",
				trigger: "onboarding",
				lockNames: ["Downstairs", "Upstairs"],
			},
		})
	);
}

describe("entryBody for a CLI-written row", () => {
	it("says via CLI and the hostname after the actor's name", () => {
		const entry = entryBody(
			row({
				kind: "perk.created",
				module: "perks",
				via: "cli",
				sessionId: "s1",
				cliHostname: "laptop",
			})
		);
		expect(entry.actor).toBe("Ada Lovelace via CLI (laptop)");
	});

	it("says via CLI alone when the hostname is unknown", () => {
		const entry = entryBody(
			row({
				kind: "perk.created",
				module: "perks",
				via: "cli",
				sessionId: "s1",
			})
		);
		expect(entry.actor).toBe("Ada Lovelace via CLI");
	});

	it("leaves the actor as the name for a web row", () => {
		expect(
			entryBody(row({ kind: "perk.created", module: "perks" })).actor
		).toBe("Ada Lovelace");
	});
});

describe("entryBody per module group", () => {
	it("words a field edit as muted, with its before and after", () => {
		const entry = entryBody(
			row({
				kind: "person.field_edit",
				module: "people",
				personId: "person1",
				details: {
					type: "fieldEdit",
					field: "phone",
					before: "",
					after: "0770 000 000",
				},
			})
		);
		expect(entry).toMatchObject({
			id: "row1",
			kind: "Field edits",
			title: "Phone changed",
			change: { before: "Empty", after: "0770 000 000" },
			muted: true,
			actor: "Ada Lovelace",
		});
	});

	it("shows no values for a field logged by name only", () => {
		const entry = entryBody(
			row({
				kind: "person.field_edit",
				module: "people",
				personId: "person1",
				details: { type: "fieldEdit", field: "venture.name" },
			})
		);
		expect(entry.title).toBe("Venture changed");
		expect(entry.detail).toBeUndefined();
	});

	it("words a door unlock with how long the door took to react", () => {
		const requestedAt = 1_800_000_000_000;
		const entry = entryBody(
			row({
				kind: "door.unlock",
				module: "door",
				slot: "downstairs",
				outcome: "ok",
				details: {
					type: "door",
					trigger: "app",
					lockNames: ["Downstairs"],
					actuation: "actuated",
					requestedAt,
					actuatedAt: requestedAt + 2300,
				},
			})
		);
		expect(entry.kind).toBe("Door");
		expect(entry.title.startsWith("Unlocked")).toBe(true);
		expect(entry.detail).toBe("2.3s");
		expect(entry.icon).toBe(ICONS.unlock);
	});

	it("words a door grant by its outcome, and names its trigger and locks", () => {
		expect(grantEntry("ok").title).toBe("Granted door access");
		expect(grantEntry("failed").title).toBe(
			"Grant of door access — failed"
		);
		expect(grantEntry("dry-run").title).toBe(
			"Grant of door access — dry run"
		);
		expect(grantEntry(undefined).title).toBe(
			"Grant of door access (result not recorded)"
		);
		expect(grantEntry("ok").detail).toBe(
			"Onboarding — Downstairs — Upstairs"
		);
	});

	it("words a door revoke by its outcome, never as revoked when it failed", () => {
		const entry = entryBody(
			row({
				kind: "door.revoke",
				module: "door",
				outcome: "failed",
				details: {
					type: "door",
					trigger: "app",
					lockNames: ["Upstairs"],
				},
			})
		);
		expect(entry.title).toBe("Revoke of door access — failed");
		expect(entry.detail).toBe("App — Upstairs");
	});

	it("says No response on a door that never reacted to the app", () => {
		const entry = entryBody(
			row({
				kind: "door.unlock",
				module: "door",
				slot: "downstairs",
				outcome: "ok",
				details: {
					type: "door",
					trigger: "app",
					lockNames: ["Downstairs"],
					actuation: "unconfirmed",
					requestedAt: 1_800_000_000_000,
				},
			})
		);
		expect(entry.detail).toBe("No response");
	});

	it("says Waiting… on a door the server is still watching", () => {
		const entry = entryBody(
			row({
				kind: "door.unlock",
				module: "door",
				slot: "downstairs",
				outcome: "ok",
				details: {
					type: "door",
					trigger: "app",
					lockNames: ["Downstairs"],
					actuation: "accepted",
					requestedAt: 1_800_000_000_000,
				},
			})
		);
		expect(entry.detail).toBe("Waiting…");
	});

	it("words a perk request status and links it to the request", () => {
		const entry = entryBody(
			row({
				kind: "perkRequest.status",
				module: "perks",
				entity: "perkRequests:req1",
				label: "Free coffee",
				subject: { table: "perkRequests", id: "req1", exists: true },
				details: { type: "perkRequest", status: "granted" },
			})
		);
		expect(entry).toMatchObject({
			kind: "Perks",
			title: "Granted request",
			detail: "Free coffee",
			href: "/perks?tab=requests&request=req1",
		});
	});

	it("words a chat approval without naming the founder who approved it", () => {
		const entry = entryBody(
			row({
				kind: "chatSuggestion.approved",
				module: "chat",
				actor: "person",
				actorName: "Ada Lovelace",
				actorId: "founder1",
				details: { type: "chat", suggestionKind: "event" },
			})
		);
		expect(entry).toMatchObject({
			kind: "Chat",
			title: "Approved a chat suggestion",
			detail: "Event",
			actor: "Ada Lovelace",
		});
		expect(`${entry.title} ${entry.detail ?? ""}`).not.toContain("Ada");
	});

	it("words a system retention row with its count and no person", () => {
		const entry = entryBody(
			row({
				kind: "system.retention",
				module: "system",
				actor: "system",
				actorName: undefined,
				details: { type: "count", count: 12 },
			})
		);
		expect(entry).toMatchObject({
			kind: "Jobs",
			actor: "System",
			title: "Cleaned up old entries",
			detail: "12 removed",
		});
	});
});

describe("entryBody actor and subject", () => {
	it("shows Someone for a person whose record is gone", () => {
		const entry = entryBody(row({ actorName: undefined }));
		expect(entry.actor).toBe("Someone");
	});

	it("shows nothing for an unknown actor with no name", () => {
		const entry = entryBody(
			row({ actor: "unknown", actorName: undefined })
		);
		expect(entry.actor).toBeUndefined();
	});

	it("marks a deleted subject after its label and gives it no link", () => {
		const entry = entryBody(
			row({
				kind: "event.deleted",
				module: "events",
				entity: "events:e1",
				label: "Dinner",
				subject: { table: "events", id: "e1", exists: false },
			})
		);
		expect(entry.detail).toBe("(deleted)");
		expect(entry.href).toBeUndefined();
	});

	it("links a live subject to its sheet", () => {
		const entry = entryBody(
			row({
				kind: "event.updated",
				module: "events",
				entity: "events:e1",
				label: "Dinner",
				subject: { table: "events", id: "e1", exists: true },
				details: { type: "fields", fields: ["name"] },
			})
		);
		expect(entry.href).toBe("/events?event=e1");
		expect(entry.detail).toBe("name");
	});
});

describe("entryBody unknown kind", () => {
	it("falls back to the Other row for a kind with no builder", () => {
		const entry = entryBody(row({ kind: "future.kind" }));
		expect(entry).toMatchObject({
			id: "row1",
			kind: "Other",
			icon: ICONS.help,
			title: "Activity",
			detail: "Update the app to see this entry",
		});
	});
});

describe("ENTRY_BODY_BY_KIND", () => {
	it("has a builder for every kind the schema holds", () => {
		const kinds = activityKind.members.map((member) => member.value);
		const missing = kinds.filter(
			(kind) => !Object.hasOwn(ENTRY_BODY_BY_KIND, kind)
		);
		expect(missing).toEqual([]);
	});
});

describe("entryBody person rows and fallbacks", () => {
	it("links a person row to the community sheet when the person exists", () => {
		const entry = entryBody(
			row({
				kind: "person.note_added",
				module: "people",
				personId: "person1",
				personName: "Grace Hopper",
			})
		);
		expect(entry.href).toBe("/community?person=person1");
	});

	it("gives a person row no link once the person is gone", () => {
		const entry = entryBody(
			row({
				kind: "person.note_added",
				module: "people",
				personId: "person1",
			})
		);
		expect(entry.href).toBeUndefined();
	});

	it("does not mark an unknown kind as deleted, even when its subject is", () => {
		const entry = entryBody(
			row({
				kind: "future.kind",
				entity: "events:e1",
				subject: { table: "events", id: "e1", exists: false },
			})
		);
		expect(entry.detail).toBe("Update the app to see this entry");
	});

	it("keeps the action and the door on a row with no outcome, and says the result is not recorded", () => {
		const entry = entryBody(
			row({
				kind: "door.lock",
				module: "door",
				slot: "downstairs",
				details: { type: "door", trigger: "app", lockNames: [] },
			})
		);
		expect(entry.title).toBe(
			"Lock of the Downstairs door (result not recorded)"
		);
		expect(entry.icon).toBe(ICONS.lock);
	});

	it("shows no actor for an actor kind this build does not know", () => {
		const entry = entryBody(
			row({ actor: "future", actorName: "Ada Lovelace" })
		);
		expect(entry.actor).toBeUndefined();
	});
});

describe("entryBody names the person a row is about", () => {
	it("leads the title with that person on the log and the other person's side", () => {
		const entry = entryBody(
			row({
				kind: "person.note_added",
				module: "people",
				personId: "person1",
				personName: "Grace Hopper",
			})
		);
		expect(entry.title).toBe("Grace Hopper: Added a note");
	});

	it("does not repeat the name on the person's own About side", () => {
		const entry = entryBody(
			row({
				kind: "person.note_added",
				module: "people",
				personId: "person1",
				personName: "Grace Hopper",
			}),
			"about"
		);
		expect(entry.title).toBe("Added a note");
	});

	it("names whose door access a Diagnostics grant changed", () => {
		const entry = entryBody(
			row({
				kind: "door.grant",
				module: "door",
				outcome: "ok",
				personId: "person1",
				personName: "Grace Hopper",
				details: { type: "door", trigger: "onboarding", lockNames: [] },
			})
		);
		expect(entry.title).toBe("Grace Hopper: Granted door access");
	});

	it("names whose access a Diagnostics revoke, unlock or lock changed", () => {
		const entry = entryBody(
			row({
				kind: "door.unlock",
				module: "door",
				outcome: "ok",
				slot: "downstairs",
				personId: "person1",
				personName: "Grace Hopper",
				details: { type: "door", trigger: "app", lockNames: [] },
			})
		);
		expect(entry.title).toBe("Grace Hopper: Unlocked the Downstairs door");
	});

	it("leaves the title alone when the row names no person", () => {
		const entry = entryBody(row({ kind: "perk.created" }));
		expect(entry.title).toBe("Created a perk");
	});

	it("leads a migrated door row that names no person with its email", () => {
		const entry = entryBody(
			row({
				kind: "door.grant",
				module: "door",
				outcome: "ok",
				email: "guest@example.com",
				details: { type: "door", trigger: "onboarding", lockNames: [] },
			})
		);
		expect(entry.title).toBe("guest@example.com: Granted door access");
	});

	it("keeps the email out of the title on the person's own About side", () => {
		const entry = entryBody(
			row({
				kind: "door.grant",
				module: "door",
				outcome: "ok",
				email: "guest@example.com",
				details: { type: "door", trigger: "onboarding", lockNames: [] },
			}),
			"about"
		);
		expect(entry.title).toBe("Granted door access");
	});
});

describe("entryBody door reaction tone", () => {
	it("keeps the warning tone on a door that never reacted to the app", () => {
		const entry = entryBody(
			row({
				kind: "door.unlock",
				module: "door",
				outcome: "ok",
				slot: "downstairs",
				details: {
					type: "door",
					trigger: "app",
					lockNames: [],
					actuation: "unconfirmed",
				},
			})
		);
		expect(entry.detail).toBe("No response");
		expect(entry.tone).toBe("warning");
	});

	it("leaves a door that reacted without a tone", () => {
		const entry = entryBody(
			row({
				kind: "door.unlock",
				module: "door",
				outcome: "ok",
				slot: "downstairs",
				details: {
					type: "door",
					trigger: "app",
					lockNames: [],
					actuation: "accepted",
				},
			})
		);
		expect(entry.tone).toBeUndefined();
	});
});

describe("entryBody sentence parts", () => {
	it("words a door unlock as the actor, the verb and the door, under Door", () => {
		const entry = entryBody(
			row({
				kind: "door.unlock",
				module: "door",
				actorName: "Lea Moser",
				label: "Front door",
				outcome: "ok",
				details: { type: "none" },
			})
		);
		expect(entry).toMatchObject({
			actor: "Lea Moser",
			verb: "unlocked",
			subject: "Front door",
			feature: "Door",
		});
	});

	it("words a field edit with its before and after, a stored value as it is", () => {
		const entry = entryBody(
			row({
				kind: "person.field_edit",
				module: "people",
				actorName: "Ada Lovelace",
				personName: "Tom Zephyrine",
				personId: "person2",
				details: {
					type: "fieldEdit",
					field: "bio",
					before: null,
					after: "Product designer",
				},
			})
		);
		expect(entry).toMatchObject({
			actor: "Ada Lovelace",
			verb: "changed the bio of",
			subject: "Tom Zephyrine",
			change: { before: "Empty", after: "Product designer" },
			feature: "People",
		});
	});

	it("words a field edit logged by name only with no change", () => {
		const entry = entryBody(
			row({
				kind: "person.field_edit",
				module: "people",
				actorName: "Ada Lovelace",
				personName: "Tom Zephyrine",
				personId: "person2",
				details: { type: "fieldEdit", field: "bio" },
			})
		);
		expect(entry.verb).toBe("changed the bio of");
		expect(entry.change).toBeUndefined();
	});

	it("names a system row's actor System", () => {
		const entry = entryBody(
			row({
				kind: "system.retention",
				module: "system",
				actor: "system",
				actorName: undefined,
				details: { type: "count", count: 3 },
			})
		);
		expect(entry).toMatchObject({ actor: "System", feature: "Jobs" });
	});

	it("takes the feature from the kind's module for every module", () => {
		for (const module of ACTIVITY_MODULES) {
			const kinds = activityKind.members
				.map((member) => member.value)
				.filter((kind) => MODULE_OF[kind] === module);
			for (const kind of kinds) {
				const entry = entryBody(row({ kind, module }));
				expect(entry.feature, kind).toBe(MODULE_LABEL[module]);
			}
		}
	});
});

describe("entryBody keeps the record name when no sentence shows", () => {
	it("puts the label back in the detail when the row has no actor name", () => {
		const entry = entryBody(
			row({
				kind: "perk.created",
				module: "perks",
				actor: "unknown",
				actorName: undefined,
				label: "Free coffee",
			})
		);
		expect(entry.verb).toBeUndefined();
		expect(entry.title).toBe("Created a perk");
		expect(entry.detail).toContain("Free coffee");
	});

	it("keeps the deleted note after the label when the row has no actor name", () => {
		const entry = entryBody(
			row({
				kind: "event.deleted",
				module: "events",
				actor: "unknown",
				actorName: undefined,
				label: "Dinner",
				subject: { table: "events", id: "e1", exists: false },
			})
		);
		expect(entry.verb).toBeUndefined();
		expect(entry.detail).toBe("Dinner (deleted)");
	});

	it("puts the changed fields in the detail for a wifi row with no actor name", () => {
		const entry = entryBody(
			row({
				kind: "wifi.updated",
				module: "space",
				actor: "unknown",
				actorName: undefined,
				details: { type: "fields", fields: ["phone"] },
			})
		);
		expect(entry.verb).toBeUndefined();
		expect(entry.title).toBe("Updated Wi-Fi");
		expect(entry.detail).toBe("Phone");
	});
});

describe("entryBody sentences for more kinds", () => {
	it("words a granted perk request as approved for the requester, with the perk as detail", () => {
		const entry = entryBody(
			row({
				kind: "perkRequest.status",
				module: "perks",
				actorName: "Grace Hopper",
				personName: "Lea Moser",
				label: "Gym pass",
				details: { type: "perkRequest", status: "granted" },
			})
		);
		expect(entry).toMatchObject({
			actor: "Grace Hopper",
			verb: "approved a perk for",
			subject: "Lea Moser",
			detail: "Gym pass",
		});
	});

	it("words a declined perk request as declined for the requester", () => {
		const entry = entryBody(
			row({
				kind: "perkRequest.status",
				module: "perks",
				personName: "Lea Moser",
				label: "Gym pass",
				details: { type: "perkRequest", status: "declined" },
			})
		);
		expect(entry.verb).toBe("declined a perk for");
	});

	it("words a check-in as checked in to the event, with no detail", () => {
		const entry = entryBody(
			row({
				kind: "event.checked_in",
				module: "events",
				actorName: "Ada Lovelace",
				personName: "Nikola Tesla",
				label: "Friday demo night",
			})
		);
		expect(entry).toMatchObject({
			verb: "checked in to",
			subject: "Friday demo night",
		});
		expect(entry.detail).toBeUndefined();
	});

	it("words a note as added to the person", () => {
		const entry = entryBody(
			row({
				kind: "person.note_added",
				module: "people",
				actorName: "Ada Lovelace",
				personName: "Tom Zephyrine",
			})
		);
		expect(entry).toMatchObject({
			verb: "added a note to",
			subject: "Tom Zephyrine",
		});
	});

	it("words a host set as set on the person", () => {
		const entry = entryBody(
			row({
				kind: "person.host_set",
				module: "people",
				actorName: "Ada Lovelace",
				personName: "Tom Zephyrine",
			})
		);
		expect(entry).toMatchObject({
			verb: "set the host of",
			subject: "Tom Zephyrine",
		});
	});
});

describe("entryBody change strip values", () => {
	it("shows only an empty value as Empty, and keeps a stored value exactly", () => {
		const entry = entryBody(
			row({
				kind: "person.field_edit",
				module: "people",
				actorName: "Ada Lovelace",
				personName: "Tom Zephyrine",
				details: {
					type: "fieldEdit",
					field: "phone",
					before: "",
					after: "iPhone",
				},
			})
		);
		expect(entry.change).toEqual({ before: "Empty", after: "iPhone" });
	});

	it("leaves an email address as stored, lower case included", () => {
		const entry = entryBody(
			row({
				kind: "person.field_edit",
				module: "people",
				actorName: "Ada Lovelace",
				personName: "Tom Zephyrine",
				details: {
					type: "fieldEdit",
					field: "phone",
					before: "ada@example.com",
					after: null,
				},
			})
		);
		expect(entry.change).toEqual({
			before: "ada@example.com",
			after: "Empty",
		});
	});
});

describe("entryBody CLI suffix in a sentence", () => {
	it("keeps the bold actor to the name and puts Via CLI at the start of the detail", () => {
		const entry = entryBody(
			row({
				kind: "perk.created",
				module: "perks",
				via: "cli",
				sessionId: "s1",
				cliHostname: "laptop",
				label: "Free coffee",
			})
		);
		expect(entry).toMatchObject({
			actor: "Ada Lovelace",
			verb: "created perk",
			subject: "Free coffee",
			detail: "Via CLI (laptop)",
		});
	});
});

describe("entryBody CLI host repeated in the detail", () => {
	it("drops the detail when it is only the CLI host name, leaving Via CLI (host)", () => {
		const entry = entryBody(
			row({
				kind: "cli.signed_in",
				module: "cli",
				actor: "person",
				actorName: "Ada Lovelace",
				via: "cli",
				sessionId: "s1",
				cliHostname: "laptop",
				label: "laptop",
			})
		);
		expect(entry).toMatchObject({
			actor: "Ada Lovelace",
			verb: "signed in a CLI",
			detail: "Via CLI (laptop)",
		});
	});
});

describe("entryBody CLI host in a row with no sentence", () => {
	it("drops a detail that is only the host, since the actor already says Via CLI (host)", () => {
		const entry = entryBody(
			row({
				kind: "cli.signed_in",
				module: "cli",
				actor: "unknown",
				actorName: undefined,
				via: "cli",
				sessionId: "s1",
				cliHostname: "laptop",
				label: "laptop",
			})
		);
		expect(entry.actor).toBe("via CLI (laptop)");
		expect(entry.detail).toBeUndefined();
	});
});

const SELF = "person1";

describe("entryBody self-written rows", () => {
	it("words a check-in as checked in to the event, with no detail, when the person checked themself in", () => {
		const entry = entryBody(
			row({
				kind: "event.checked_in",
				module: "events",
				actorId: SELF,
				actorName: "Tom Zephyrine",
				personId: SELF,
				personName: "Tom Zephyrine",
				label: "Friday demo night",
			})
		);
		expect(entry).toMatchObject({
			actor: "Tom Zephyrine",
			verb: "checked in to",
			subject: "Friday demo night",
		});
		expect(entry.detail).toBeUndefined();
	});

	it("words a check-in by someone else the same way, with the event as subject", () => {
		const entry = entryBody(
			row({
				kind: "event.checked_in",
				module: "events",
				actorId: "staff1",
				actorName: "Ada Lovelace",
				personId: SELF,
				personName: "Tom Zephyrine",
				label: "Friday demo night",
			})
		);
		expect(entry).toMatchObject({
			verb: "checked in to",
			subject: "Friday demo night",
		});
	});

	it("reads a step the person completed themself with the step as subject", () => {
		const entry = entryBody(
			row({
				kind: "person.step",
				module: "people",
				actorId: SELF,
				actorName: "Tom Zephyrine",
				personId: SELF,
				personName: "Tom Zephyrine",
				details: { type: "step", stepId: "whatsapp" },
			})
		);
		expect(entry).toMatchObject({
			actor: "Tom Zephyrine",
			verb: "completed",
			subject: stepLabel("whatsapp"),
		});
		expect(entry.detail).toBeUndefined();
	});

	it("keeps the for-form for a step someone else completed for the person", () => {
		const entry = entryBody(
			row({
				kind: "person.step",
				module: "people",
				actorId: "staff1",
				actorName: "Ada Lovelace",
				personId: SELF,
				personName: "Tom Zephyrine",
				details: { type: "step", stepId: "whatsapp" },
			})
		);
		expect(entry).toMatchObject({
			verb: "completed a step for",
			subject: "Tom Zephyrine",
			detail: stepLabel("whatsapp"),
		});
	});

	it("reads a field the person edited on their own profile with the field as subject", () => {
		const entry = entryBody(
			row({
				kind: "person.field_edit",
				module: "people",
				actorId: SELF,
				actorName: "Tom Zephyrine",
				personId: SELF,
				personName: "Tom Zephyrine",
				details: {
					type: "fieldEdit",
					field: "phone",
					before: "",
					after: "iPhone",
				},
			})
		);
		expect(entry).toMatchObject({
			actor: "Tom Zephyrine",
			verb: "changed their",
			subject: "phone",
			change: { before: "Empty", after: "iPhone" },
		});
	});

	it("keeps the of-form for a field someone else edited", () => {
		const entry = entryBody(
			row({
				kind: "person.field_edit",
				module: "people",
				actorId: "staff1",
				actorName: "Ada Lovelace",
				personId: SELF,
				personName: "Tom Zephyrine",
				details: { type: "fieldEdit", field: "phone", after: "iPhone" },
			})
		);
		expect(entry.verb).toBe("changed the phone of");
		expect(entry.subject).toBe("Tom Zephyrine");
	});
});

describe("entryBody detail when no sentence shows", () => {
	it("does not repeat the step or the template in the detail when no sentence shows", () => {
		const step = entryBody(
			row({
				kind: "person.step",
				module: "people",
				actor: "unknown",
				actorName: undefined,
				personName: "Tom Zephyrine",
				details: { type: "step", stepId: "whatsapp" },
			})
		);
		expect(step.detail).toBeUndefined();
		const email = entryBody(
			row({
				kind: "person.email",
				module: "people",
				actor: "unknown",
				actorName: undefined,
				personName: "Tom Zephyrine",
				details: { type: "email", template: "welcome" },
			})
		);
		expect(email.detail).toBeUndefined();
	});
});

describe("entryBody contacted perk request", () => {
	it("words a contacted request as contacted the requester, with About the perk as detail", () => {
		const entry = entryBody(
			row({
				kind: "perkRequest.status",
				module: "perks",
				actorName: "Grace Hopper",
				personName: "Lea Moser",
				label: "Gym pass",
				details: { type: "perkRequest", status: "contacted" },
			})
		);
		expect(entry).toMatchObject({
			verb: "contacted",
			subject: "Lea Moser",
			detail: "About Gym pass",
		});
	});
});

describe("entryBody subjectless sentences", () => {
	it("words a CLI sign-in as the actor's name and the verb, with the label as detail", () => {
		const entry = entryBody(
			row({
				kind: "cli.signed_in",
				module: "cli",
				actorName: "Ada Lovelace",
				label: "laptop",
				details: { type: "none" },
			})
		);
		expect(entry).toMatchObject({
			actor: "Ada Lovelace",
			verb: "signed in a CLI",
			title: "Signed in a CLI",
			detail: "laptop",
			feature: "CLI",
		});
		expect(entry.subject).toBeUndefined();
	});

	it("gives every CLI kind a verb in the lower-cased form of its title", () => {
		const cliKinds = activityKind.members
			.map((member) => member.value)
			.filter((kind) => kind.startsWith("cli."));
		expect(cliKinds).toHaveLength(6);
		for (const kind of cliKinds) {
			const entry = entryBody(
				row({ kind, module: "cli", actorName: "Ada Lovelace" })
			);
			expect(entry.verb, kind).toBe(
				// oxlint-disable-next-line eslint/no-restricted-properties -- the expectation is the title with its first letter lower-cased
				entry.title.charAt(0).toLowerCase() + entry.title.slice(1)
			);
			expect(entry.verb, kind).not.toMatch(/^[A-Z]/);
		}
	});

	it("words a Wi-Fi opening as the person's verb, with no subject", () => {
		const entry = entryBody(
			row({
				kind: "person.wifi_open",
				module: "people",
				actorId: "p1",
				personId: "p1",
				actorName: "Tom Zephyrine",
				personName: "Tom Zephyrine",
			})
		);
		expect(entry).toMatchObject({
			actor: "Tom Zephyrine",
			verb: "opened Wi-Fi",
			feature: "People",
		});
		expect(entry.subject).toBeUndefined();
	});

	it("shows a job's title, and why it failed", () => {
		const entry = entryBody(
			row({
				kind: "system.job_run",
				module: "system",
				actor: "system",
				actorName: undefined,
				details: {
					type: "job",
					job: "weather",
					outcome: "failed",
					reason: "unreachable",
				},
			})
		);
		expect(entry).toMatchObject({
			title: "Weather check failed",
			actor: "System",
			detail: "The service did not answer",
		});
	});

	it("words a system job as System and its verb, with the count as detail", () => {
		const entry = entryBody(
			row({
				kind: "system.retention",
				module: "system",
				actor: "system",
				actorName: undefined,
				details: { type: "count", count: 3 },
			})
		);
		expect(entry).toMatchObject({
			actor: "System",
			verb: "cleaned up old entries",
			detail: "3 removed",
		});
	});

	it("keeps a record verb's title when the row has a verb but no subject name", () => {
		const entry = entryBody(
			row({
				kind: "perk.created",
				module: "perks",
				actorName: "Ada Lovelace",
				label: undefined,
			})
		);
		expect(entry.verb).toBeUndefined();
		expect(entry.title).toBe("Created a perk");
	});

	it("drops the actor from the meta line when the title already leads with that name", () => {
		const entry = entryBody(
			row({
				kind: "door.unlock",
				module: "door",
				actorId: "p1",
				personId: "p1",
				actorName: "Ada Lovelace",
				personName: "Ada Lovelace",
				outcome: undefined,
			}),
			"other"
		);
		expect(entry.title).toBe(
			"Ada Lovelace: Unlock of a door (result not recorded)"
		);
		expect(entry.verb).toBeUndefined();
		expect(entry.actor).toBeUndefined();
	});

	it("keeps the actor in the meta line when the title leads with someone else", () => {
		const entry = entryBody(
			row({
				kind: "application.scored",
				module: "people",
				actorName: "Ada Lovelace",
				personName: "Tom Zephyrine",
				personId: "p2",
			}),
			"other"
		);
		expect(entry.title).toBe("Tom Zephyrine: Application scored");
		expect(entry.actor).toBe("Ada Lovelace");
	});
});

describe("entryBody names no other person in a subjectless sentence", () => {
	it("keeps a merge's board actor and names the kept person as the subject", () => {
		const entry = entryBody(
			row({
				kind: "person.merge",
				module: "people",
				actorId: "staff1",
				actorName: "Ada Lovelace",
				personId: "keep1",
				personName: "Tom Zephyrine",
				details: {
					type: "merge",
					droppedEmail: "old@example.com",
				},
			})
		);
		expect(entry).toMatchObject({
			actor: "Ada Lovelace",
			verb: "merged a duplicate into",
			subject: "Tom Zephyrine",
			detail: "was old@example.com",
		});
	});

	it("falls back to the title with the person's name for a system-written session end on someone else", () => {
		const entry = entryBody(
			row({
				kind: "cli.session_revoked",
				module: "cli",
				actor: "system",
				actorName: undefined,
				personId: "p2",
				personName: "Tom Zephyrine",
				label: "laptop",
			}),
			"other"
		);
		expect(entry.verb).toBeUndefined();
		expect(entry.title).toBe("Tom Zephyrine: Ended a CLI session");
		expect(entry.actor).toBe("System");
	});

	it("keeps a session the person ended themself as a subjectless sentence", () => {
		const entry = entryBody(
			row({
				kind: "cli.session_revoked",
				module: "cli",
				actorId: "p1",
				actorName: "Ada Lovelace",
				personId: "p1",
				personName: "Ada Lovelace",
				label: "laptop",
			})
		);
		expect(entry).toMatchObject({
			actor: "Ada Lovelace",
			verb: "ended a CLI session",
		});
	});

	it("words a visitor's own registration as registered as a visitor", () => {
		const entry = entryBody(
			row({
				kind: "visitor.registered",
				module: "people",
				actorId: "p1",
				personId: "p1",
				actorName: "Tom Zephyrine",
				personName: "Tom Zephyrine",
			})
		);
		expect(entry).toMatchObject({
			actor: "Tom Zephyrine",
			verb: "registered as a visitor",
		});
		expect(entry.subject).toBeUndefined();
	});

	it("falls back to the title for a board confirmation of someone else's visit", () => {
		const entry = entryBody(
			row({
				kind: "visitor.confirmed",
				module: "people",
				actorId: "staff1",
				actorName: "Ada Lovelace",
				personId: "p1",
				personName: "Tom Zephyrine",
			}),
			"other"
		);
		expect(entry.verb).toBeUndefined();
		expect(entry.title).toBe("Tom Zephyrine: Confirmed a visitor");
	});
});

describe("entryBody transition change strip", () => {
	it("shows a transition's stored before and after in the change strip", () => {
		const entry = entryBody(
			row({
				kind: "tv.transition_set",
				module: "tv",
				actorName: "Ada Lovelace",
				details: {
					type: "fieldEdit",
					field: "transition",
					before: "",
					after: "cut",
				},
			})
		);
		expect(entry).toMatchObject({
			verb: "set the TV transition",
			change: { before: "Empty", after: "cut" },
		});
	});
});
