import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../_generated/dataModel";

import { entityKey } from "./entry.ts";
import { fromDoorLog, fromPersonEvent } from "./fromLegacy.ts";

const PERSON = "people-ada" as Id<"people">;
const ACTOR = "people-grace" as Id<"people">;

function event(
	fields: Pick<Doc<"personEvents">, "kind"> & Partial<Doc<"personEvents">>
): Doc<"personEvents"> {
	return {
		_id: "personEvents-1" as Id<"personEvents">,
		_creationTime: 0,
		personId: PERSON,
		at: 1000,
		...fields,
	};
}

function doorRow(fields: Partial<Doc<"doorLog">> = {}): Doc<"doorLog"> {
	return {
		_id: "doorLog-1" as Id<"doorLog">,
		_creationTime: 0,
		at: 2000,
		operation: "unlock",
		trigger: "app",
		email: "ada@example.com",
		name: "Ada Example",
		lockNames: ["Front door"],
		outcome: "ok",
		slot: "downstairs",
		durationMs: 5000,
		actuation: "actuated",
		requestedAt: 1900,
		actuatedAt: 1950,
		...fields,
	};
}

describe("fromPersonEvent", () => {
	it("maps a transition to person.transition with event, from and to", () => {
		expect(
			fromPersonEvent(
				event({
					kind: "transition",
					event: "promote",
					from: "queued",
					to: "active",
				})
			)
		).toEqual({
			ok: true,
			entry: {
				at: 1000,
				migrated: true,
				personId: PERSON,
				kind: "person.transition",
				details: {
					type: "transition",
					event: "promote",
					from: "queued",
					to: "active",
				},
			},
		});
	});

	it("keeps the scalar values of an allow-listed field edit", () => {
		expect(
			fromPersonEvent(
				event({
					kind: "field_edit",
					field: "tier",
					before: "guest",
					after: "member",
				})
			)
		).toMatchObject({
			ok: true,
			entry: {
				kind: "person.field_edit",
				details: {
					type: "fieldEdit",
					field: "tier",
					before: "guest",
					after: "member",
				},
			},
		});
	});

	it("keeps no values for a field edit on a field outside the allow-list", () => {
		const result = fromPersonEvent(
			event({
				kind: "field_edit",
				field: "notes",
				before: "old text",
				after: "new text",
			})
		);
		expect(result).toEqual({
			ok: true,
			entry: {
				at: 1000,
				migrated: true,
				personId: PERSON,
				kind: "person.field_edit",
				details: { type: "fieldEdit", field: "notes" },
			},
		});
	});

	it("drops a non-scalar value on an allow-listed field and keeps the scalar one", () => {
		const result = fromPersonEvent(
			event({
				kind: "field_edit",
				field: "firstName",
				before: { nested: true },
				after: "Ada",
			})
		);
		expect(result).toMatchObject({
			ok: true,
			entry: {
				details: {
					type: "fieldEdit",
					field: "firstName",
					after: "Ada",
				},
			},
		});
		if (!result.ok) throw new Error("expected a mapped row");
		expect(result.entry.details).not.toHaveProperty("before");
	});

	it("maps a board_task to person.board_task with the step id from meta", () => {
		expect(
			fromPersonEvent(event({ kind: "board_task", meta: "welcome-call" }))
		).toMatchObject({
			ok: true,
			entry: {
				kind: "person.board_task",
				details: { type: "step", stepId: "welcome-call" },
			},
		});
	});

	it("maps a self-serve step to person.step", () => {
		expect(
			fromPersonEvent(event({ kind: "step", meta: "wifi-ack" }))
		).toMatchObject({
			ok: true,
			entry: {
				kind: "person.step",
				details: { type: "step", stepId: "wifi-ack" },
			},
		});
	});

	it("maps a door row to door.override with its state", () => {
		expect(
			fromPersonEvent(
				event({ kind: "door", before: "none", after: "force_on" })
			)
		).toEqual({
			ok: true,
			entry: {
				at: 1000,
				migrated: true,
				personId: PERSON,
				kind: "door.override",
				details: { type: "doorOverride", state: "force_on" },
			},
		});
	});

	it("maps an email row with a string meta to its template", () => {
		expect(
			fromPersonEvent(event({ kind: "email", meta: "invite" }))
		).toMatchObject({
			ok: true,
			entry: {
				kind: "person.email",
				details: { type: "email", template: "invite" },
			},
		});
	});

	it("maps an email row with an object meta to meta.template", () => {
		expect(
			fromPersonEvent(
				event({ kind: "email", meta: { template: "magic-link" } })
			)
		).toMatchObject({
			ok: true,
			entry: { details: { type: "email", template: "magic-link" } },
		});
	});

	it("maps a wifi row to person.wifi_open with no details", () => {
		expect(fromPersonEvent(event({ kind: "wifi" }))).toEqual({
			ok: true,
			entry: {
				at: 1000,
				migrated: true,
				personId: PERSON,
				kind: "person.wifi_open",
				details: { type: "none" },
			},
		});
	});

	it("maps a merge row and keeps droppedEmail from meta", () => {
		expect(
			fromPersonEvent(
				event({
					kind: "merge",
					meta: { droppedEmail: "old@example.com" },
				})
			)
		).toMatchObject({
			ok: true,
			entry: {
				kind: "person.merge",
				details: { type: "merge", droppedEmail: "old@example.com" },
			},
		});
	});

	it("maps a requested perk row to perkRequest.requested with the perk's title as label", () => {
		const result = fromPersonEvent(
			event({
				kind: "perk",
				event: "requested",
				perkRequestId: "perkRequests-1" as Id<"perkRequests">,
				meta: { perkId: "perks-1" },
			}),
			{ valid: true, title: "Cloud credits" }
		);
		expect(result).toEqual({
			ok: true,
			entry: {
				at: 1000,
				migrated: true,
				personId: PERSON,
				kind: "perkRequest.requested",
				entity: entityKey("perkRequests", "perkRequests-1"),
				related: entityKey("perks", "perks-1"),
				label: "Cloud credits",
				details: { type: "perkRequest", status: "requested" },
			},
		});
	});

	it("maps a later perk status to perkRequest.status with no label when the perk is gone", () => {
		expect(
			fromPersonEvent(
				event({
					kind: "perk",
					event: "granted",
					perkRequestId: "perkRequests-1" as Id<"perkRequests">,
					meta: { perkId: "perks-1" },
				}),
				{ valid: true, title: undefined }
			)
		).toEqual({
			ok: true,
			entry: {
				at: 1000,
				migrated: true,
				personId: PERSON,
				kind: "perkRequest.status",
				entity: entityKey("perkRequests", "perkRequests-1"),
				related: entityKey("perks", "perks-1"),
				details: { type: "perkRequest", status: "granted" },
			},
		});
	});

	it("keeps actorId in the migrated branch when the old row had one", () => {
		expect(
			fromPersonEvent(event({ kind: "wifi", actorId: ACTOR, at: 42 }))
		).toMatchObject({
			ok: true,
			entry: { migrated: true, actorId: ACTOR, at: 42 },
		});
	});

	it("fails a transition with no event", () => {
		expect(fromPersonEvent(event({ kind: "transition" }))).toEqual({
			ok: false,
			reason: "transition has no event",
		});
	});

	it("fails a field edit with no field", () => {
		expect(fromPersonEvent(event({ kind: "field_edit" }))).toEqual({
			ok: false,
			reason: "field_edit has no field",
		});
	});

	it("fails a step whose meta is not a string or number", () => {
		expect(
			fromPersonEvent(event({ kind: "step", meta: { id: "x" } }))
		).toEqual({ ok: false, reason: "step meta is not an id" });
	});

	it("fails a door row whose state is outside the override union", () => {
		expect(
			fromPersonEvent(event({ kind: "door", after: "reason text" }))
		).toEqual({
			ok: false,
			reason: "door override reason text is not a state",
		});
	});

	it("fails an email row with no template", () => {
		expect(fromPersonEvent(event({ kind: "email" }))).toEqual({
			ok: false,
			reason: "email has no template",
		});
	});

	it("fails a perk row whose perkId is not a perks id", () => {
		expect(
			fromPersonEvent(
				event({
					kind: "perk",
					event: "requested",
					perkRequestId: "perkRequests-1" as Id<"perkRequests">,
					meta: { perkId: "not a perk" },
				}),
				{ valid: false, title: undefined }
			)
		).toEqual({ ok: false, reason: "perk perkId is not a perks id" });
	});

	it("fails a perk row with no perkId in meta", () => {
		expect(
			fromPersonEvent(
				event({
					kind: "perk",
					event: "requested",
					perkRequestId: "perkRequests-1" as Id<"perkRequests">,
				})
			)
		).toEqual({ ok: false, reason: "perk meta has no perkId" });
	});

	it("fails a perk row whose event is not a request status", () => {
		expect(
			fromPersonEvent(
				event({
					kind: "perk",
					event: "shipped",
					perkRequestId: "perkRequests-1" as Id<"perkRequests">,
					meta: { perkId: "perks-1" },
				}),
				{ valid: true, title: undefined }
			)
		).toEqual({
			ok: false,
			reason: "perk event shipped is not a request status",
		});
	});

	it("fails a row whose kind is not an old personEvents kind", () => {
		const row = event({ kind: "wifi" });
		expect(
			fromPersonEvent({ ...row, kind: "person.guest_access" as never })
		).toEqual({ ok: false, reason: "unknown kind person.guest_access" });
	});
});

describe("fromDoorLog", () => {
	it("maps an app unlock to door.unlock with the door details, label and top-level slot and outcome", () => {
		expect(fromDoorLog(doorRow({ personId: PERSON }), undefined)).toEqual({
			ok: true,
			entry: {
				at: 2000,
				system: true,
				personId: PERSON,
				kind: "door.unlock",
				label: "Front door",
				slot: "downstairs",
				outcome: "ok",
				details: {
					type: "door",
					trigger: "app",
					lockNames: ["Front door"],
					durationMs: 5000,
					actuation: "actuated",
					requestedAt: 1900,
					actuatedAt: 1950,
				},
			},
		});
	});

	it("maps a row with no actor to the system branch, and one with an actor to the migrated branch", () => {
		expect(fromDoorLog(doorRow({ personId: PERSON }))).toMatchObject({
			ok: true,
			entry: { system: true },
		});
		expect(
			fromDoorLog(doorRow({ personId: PERSON, actorId: ACTOR }))
		).toMatchObject({
			ok: true,
			entry: { migrated: true, actorId: ACTOR },
		});
	});

	it("keeps a fixed app string as the detail", () => {
		expect(
			fromDoorLog(doorRow({ personId: PERSON, detail: "offline" }))
		).toMatchObject({
			ok: true,
			entry: { details: { detail: "offline" } },
		});
	});

	it("keeps a lifecycle event type name as the detail", () => {
		expect(
			fromDoorLog(
				doorRow({
					personId: PERSON,
					trigger: "lifecycle",
					detail: "KICK_OUT",
				})
			)
		).toMatchObject({
			ok: true,
			entry: { details: { detail: "KICK_OUT" } },
		});
	});

	it("keeps a door error message the writers built from doorMessages", () => {
		const message = "The door provider could not complete the request.";
		expect(
			fromDoorLog(
				doorRow({
					personId: PERSON,
					outcome: "failed",
					detail: message,
				})
			)
		).toMatchObject({ ok: true, entry: { details: { detail: message } } });
	});

	it("drops the detail of a lifecycle row when it is not an event type name", () => {
		const result = fromDoorLog(
			doorRow({
				personId: PERSON,
				trigger: "lifecycle",
				detail: "NOT_AN_EVENT",
			})
		);
		if (!result.ok) throw new Error("expected a mapped row");
		expect(result.entry.details).not.toHaveProperty("detail");
	});

	it("drops an uppercase token on a non-lifecycle trigger", () => {
		const result = fromDoorLog(
			doorRow({ personId: PERSON, trigger: "app", detail: "KICK_OUT" })
		);
		if (!result.ok) throw new Error("expected a mapped row");
		expect(result.entry.details).not.toHaveProperty("detail");
	});

	it("drops a free-text detail that is not a system string", () => {
		const result = fromDoorLog(
			doorRow({ personId: PERSON, detail: "Let me in, it is Ada" })
		);
		if (!result.ok) throw new Error("expected a mapped row");
		expect(result.entry.details).not.toHaveProperty("detail");
	});

	it("drops the detail of an override row even when it reads like a system string", () => {
		const result = fromDoorLog(
			doorRow({
				personId: PERSON,
				trigger: "override",
				detail: "offline",
				operation: "lock",
			})
		);
		if (!result.ok) throw new Error("expected a mapped row");
		expect(result.entry.details).not.toHaveProperty("detail");
	});

	it("drops a board member's reason from an override row", () => {
		const result = fromDoorLog(
			doorRow({
				personId: PERSON,
				trigger: "override",
				detail: "Ada is at the back, let her in",
				operation: "unlock",
			})
		);
		if (!result.ok) throw new Error("expected a mapped row");
		expect(result.entry.details).not.toHaveProperty("detail");
	});

	it("maps a grant row with no lock names to door.grant with no label", () => {
		const grant: Doc<"doorLog"> = {
			_id: "doorLog-2" as Id<"doorLog">,
			_creationTime: 0,
			at: 2000,
			operation: "grant",
			trigger: "lifecycle",
			email: "ada@example.com",
			name: "Ada Example",
			lockNames: [],
			outcome: "ok",
			personId: PERSON,
		};
		expect(fromDoorLog(grant)).toEqual({
			ok: true,
			entry: {
				at: 2000,
				system: true,
				personId: PERSON,
				kind: "door.grant",
				outcome: "ok",
				details: { type: "door", trigger: "lifecycle", lockNames: [] },
			},
		});
	});

	it("keeps the email of a row with no personId when no person resolves", () => {
		const row = doorRow({ email: "guest@example.com" });
		expect(fromDoorLog(row, undefined)).toEqual({
			ok: true,
			entry: {
				at: 2000,
				system: true,
				email: "guest@example.com",
				label: "Front door",
				kind: "door.unlock",
				slot: "downstairs",
				outcome: "ok",
				details: {
					type: "door",
					trigger: "app",
					lockNames: ["Front door"],
					durationMs: 5000,
					actuation: "actuated",
					requestedAt: 1900,
					actuatedAt: 1950,
				},
			},
		});
	});

	it("gives an email-only row the personId of the person holding its email, and drops the email", () => {
		const row = doorRow({ email: "ada@example.com" });
		const result = fromDoorLog(row, PERSON);
		expect(result).toMatchObject({ ok: true, entry: { personId: PERSON } });
		if (!result.ok) throw new Error("expected a mapped row");
		expect(result.entry).not.toHaveProperty("email");
	});

	it("drops the name and keeps no email when the row has a personId", () => {
		const result = fromDoorLog(doorRow({ personId: PERSON }), undefined);
		if (!result.ok) throw new Error("expected a mapped row");
		expect(result.entry).not.toHaveProperty("email");
		expect(result.entry).not.toHaveProperty("name");
	});
});
