import { describe, expect, it } from "vitest";

import { activityKind } from "../../../convex/lib/activity/kinds.ts";
import type { LogEntry } from "../../../convex/lib/activity/read.ts";
import { ICONS } from "../icons.ts";

import { ENTRY_BODY_BY_KIND, entryBody } from "./entryBody.ts";

const AT = 1_800_000_000_000;

function row(over: Record<string, unknown>): LogEntry {
	return {
		_id: "row1",
		_creationTime: AT,
		at: AT,
		kind: "perk.created",
		module: "perks",
		actor: "person",
		actorName: "Ada Lovelace",
		details: { type: "none" },
		...over,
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
			detail: "empty → 0770 000 000",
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
			kind: "System",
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
		expect(entry.detail).toBe("Dinner (deleted)");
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
		expect(entry.detail).toBe("Dinner — name");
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
