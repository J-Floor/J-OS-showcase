import type { TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { asBackend } from "../../../test-stubs/heldCardTesting.ts";
import { zonedLocalFromEpoch, SITE_TIMEZONE } from "../../lib/time.ts";
import schema from "../../schema.ts";
import { commandEntry } from "../commandRegistry.ts";
import { heldCardOf, type HeldCard, type HeldCardSpec } from "../heldCard.ts";

import { PEOPLE_CARD_SPECS } from "./people.ts";

type Backend = TestConvex<typeof schema>;

const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);
const DEC_31 = Date.UTC(2026, 11, 31, 9, 0, 0);
const DEC_15 = Date.UTC(2026, 11, 15, 9, 0, 0);

function specFor(command: string): HeldCardSpec {
	return PEOPLE_CARD_SPECS[command] ?? {};
}

/** A person row; the fields a test does not name keep their defaults. */
async function seedPerson(
	backend: Backend,
	fields: {
		tier: "prospect" | "guest" | "member" | "board";
		stage: "verified" | "active" | "expired" | "onboarding";
		email?: string;
		accessUntil?: number;
		accessUntilLocal?: string;
		venture?: { name: string };
		hostedById?: string;
		onboarding?: { steps: Record<string, { completedAt: number }> };
	}
) {
	return backend.run((context) =>
		context.db.insert("people", {
			email: fields.email ?? "member@example.com",
			firstName: "Ada",
			lastName: "Lovelace",
			stageSince: T0,
			verifiedAt: T0,
			...fields,
		} as never)
	);
}

/** The card a held call makes, read through the real manifest entry and this spec. */
async function cardOf(
	backend: Backend,
	command: string,
	args: Record<string, unknown>
): Promise<HeldCard> {
	return backend.run((context) =>
		heldCardOf(context, commandEntry(command)!, args, specFor(command))
	);
}

describe("PEOPLE_CARD_SPECS: people.update", () => {
	it("maps a flat venture arg to its nested venture path for before", async () => {
		const backend = asBackend();
		const id = await seedPerson(backend, {
			tier: "prospect",
			stage: "verified",
			venture: { name: "Old Co" },
		});
		const card = await cardOf(backend, "people.update", {
			id: String(id),
			ventureName: "New Co",
		});
		const [record] = card.records;
		expect(record.values).toEqual({ ventureName: "New Co" });
		expect(record.before).toEqual({ ventureName: "Old Co" });
		expect(record.fields).toEqual(["ventureName"]);
	});

	it("leaves out an email that differs from the held one only by case or spacing", async () => {
		const backend = asBackend();
		const id = await seedPerson(backend, {
			tier: "prospect",
			stage: "verified",
			email: "Member@Example.com",
		});
		const card = await cardOf(backend, "people.update", {
			id: String(id),
			email: "  member@example.com ",
		});
		expect(card.records[0].fields).toEqual([]);
	});

	it("leaves out a text arg that differs from the held one only by spacing", async () => {
		const backend = asBackend();
		const id = await seedPerson(backend, {
			tier: "prospect",
			stage: "verified",
			venture: { name: "Same Co " },
		});
		const card = await cardOf(backend, "people.update", {
			id: String(id),
			ventureName: "Same Co",
		});
		expect(card.records[0].fields).toEqual([]);
	});

	it("leaves out an arg that does not change the person", async () => {
		const backend = asBackend();
		const id = await seedPerson(backend, {
			tier: "prospect",
			stage: "verified",
			venture: { name: "Same Co" },
		});
		const card = await cardOf(backend, "people.update", {
			id: String(id),
			ventureName: "Same Co",
		});
		expect(card.records[0].fields).toEqual([]);
	});
});

describe("PEOPLE_CARD_SPECS: a lifecycle change", () => {
	it("shows a board-approved member's stage move from applicant to member", async () => {
		const backend = asBackend();
		const id = await seedPerson(backend, {
			tier: "prospect",
			stage: "verified",
		});
		const card = await cardOf(backend, "applications.decide", {
			personId: String(id),
			decision: { kind: "member" },
		});
		const [record] = card.records;
		expect(record.values).toMatchObject({ tier: "member" });
		expect(record.before).toMatchObject({ tier: "prospect" });
	});

	it("shows a guest's access window moving from its old date to the new one", async () => {
		const backend = asBackend();
		const id = await seedPerson(backend, {
			tier: "guest",
			stage: "active",
			accessUntil: DEC_31,
		});
		const card = await cardOf(backend, "guests.set-access", {
			id: String(id),
			expiresAt: DEC_15,
		});
		const [record] = card.records;
		expect(record.values).toEqual({
			accessUntil: DEC_15,
			accessUntilLocal: zonedLocalFromEpoch(DEC_15, SITE_TIMEZONE),
		});
		expect(record.before).toEqual({
			accessUntil: DEC_31,
			accessUntilLocal: null,
		});
		expect(record.fields).toEqual(["accessUntil", "accessUntilLocal"]);
	});

	it("leaves out a window that already ends on the date the person holds", async () => {
		const backend = asBackend();
		const id = await seedPerson(backend, {
			tier: "guest",
			stage: "active",
			accessUntil: DEC_31,
			accessUntilLocal: zonedLocalFromEpoch(DEC_31, SITE_TIMEZONE),
		});
		const card = await cardOf(backend, "guests.set-access", {
			id: String(id),
			expiresAt: DEC_31,
		});
		expect(card.records[0].fields).toEqual([]);
	});

	it("carries the window's end as the local day the sheet dates it, for a 00:00:01 end", async () => {
		// 00:00:01 on 15 Dec in the site zone (UTC+1 in December): the end-of-day-exclusive form.
		const end = Date.UTC(2026, 11, 14, 23, 0, 1);
		const backend = asBackend();
		const id = await seedPerson(backend, {
			tier: "guest",
			stage: "active",
			accessUntil: DEC_31,
			accessUntilLocal: zonedLocalFromEpoch(DEC_31, SITE_TIMEZONE),
		});
		const card = await cardOf(backend, "guests.set-access", {
			id: String(id),
			expiresAt: end,
		});
		const [record] = card.records;
		expect(record.values.accessUntilLocal).toBe(
			zonedLocalFromEpoch(end, SITE_TIMEZONE)
		);
		expect(record.before.accessUntilLocal).toBe(
			zonedLocalFromEpoch(DEC_31, SITE_TIMEZONE)
		);
	});

	it("clears both window keys when a guest is upgraded to member (the window drops)", async () => {
		const backend = asBackend();
		const id = await seedPerson(backend, {
			tier: "guest",
			stage: "active",
			accessUntil: DEC_31,
			accessUntilLocal: zonedLocalFromEpoch(DEC_31, SITE_TIMEZONE),
		});
		const card = await cardOf(backend, "guests.upgrade-to-member", {
			id: String(id),
		});
		expect(card.records[0].values).toMatchObject({
			accessUntil: null,
			accessUntilLocal: null,
		});
	});

	it("shows no change when the machine refuses the event", async () => {
		const backend = asBackend();
		const id = await seedPerson(backend, {
			tier: "member",
			stage: "active",
		});
		const card = await cardOf(backend, "people.transition", {
			personId: String(id),
			event: { type: "SET_SCORE" },
		});
		expect(card.records[0].fields).toEqual([]);
	});

	it("shows a kicked member moving to former", async () => {
		const backend = asBackend();
		const id = await seedPerson(backend, {
			tier: "member",
			stage: "active",
		});
		const card = await cardOf(backend, "people.kick-out", {
			id: String(id),
		});
		const [record] = card.records;
		expect(record.values).toMatchObject({ tier: "former" });
		expect(record.before).toMatchObject({ tier: "member" });
	});

	it("shows the board-only step's id as the step ticked after, none before", async () => {
		const backend = asBackend();
		const id = await seedPerson(backend, {
			tier: "member",
			stage: "onboarding",
		});
		const card = await cardOf(backend, "people.complete-board-step", {
			personId: String(id),
			stepId: "whatsapp",
		});
		const [record] = card.records;
		expect(record.values).toEqual({ boardStep: "whatsapp" });
		expect(record.before).toEqual({ boardStep: null });
	});
});

/** A board member the host picker can name. */
async function seedHost(backend: Backend) {
	return backend.run((context) =>
		context.db.insert("people", {
			email: "host@example.com",
			firstName: "Grace",
			lastName: "Hopper",
			tier: "board",
			stage: "active",
			stageSince: T0,
		} as never)
	);
}

describe("PEOPLE_CARD_SPECS: hosts and names", () => {
	it("guests.set-host shows the new host with its name from the server", async () => {
		const backend = asBackend();
		const guestId = await seedPerson(backend, {
			tier: "guest",
			stage: "active",
		});
		const hostId = await seedHost(backend);
		const card = await cardOf(backend, "guests.set-host", {
			id: String(guestId),
			hostedById: String(hostId),
		});
		const [record] = card.records;
		expect(record.values).toEqual({ hostedById: String(hostId) });
		expect(record.before).toEqual({ hostedById: null });
		expect(record.names[String(hostId)]).toContain("Grace");
	});

	it("guests.set-host shows no change when the host is already set", async () => {
		const backend = asBackend();
		const hostId = await seedHost(backend);
		const guestId = await seedPerson(backend, {
			tier: "guest",
			stage: "active",
			hostedById: String(hostId),
		});
		const card = await cardOf(backend, "guests.set-host", {
			id: String(guestId),
			hostedById: String(hostId),
		});
		expect(card.records[0].fields).toEqual([]);
	});

	it("an approval as a guest with a host names that host", async () => {
		const backend = asBackend();
		const hostId = await seedHost(backend);
		const applicantId = await seedPerson(backend, {
			tier: "prospect",
			stage: "verified",
		});
		const card = await cardOf(backend, "applications.decide", {
			personId: String(applicantId),
			decision: {
				kind: "guest",
				hostedById: hostId,
			},
		});
		const [record] = card.records;
		expect(record.values).toMatchObject({
			tier: "guest",
			hostedById: String(hostId),
		});
		expect(record.names[String(hostId)]).toContain("Grace");
	});

	it("people.update stores a text arg as the handler does: trimmed", async () => {
		const backend = asBackend();
		const id = await seedPerson(backend, {
			tier: "prospect",
			stage: "verified",
			venture: { name: "Old Co" },
		});
		const card = await cardOf(backend, "people.update", {
			id: String(id),
			ventureName: "  New Co  ",
		});
		expect(card.records[0].values).toEqual({ ventureName: "New Co" });
	});
});

describe("PEOPLE_CARD_SPECS: a refused name", () => {
	it("shows a blank first name as the call sent it, so the approver sees what would be refused", async () => {
		const backend = asBackend();
		const id = await seedPerson(backend, {
			tier: "prospect",
			stage: "verified",
		});
		const card = await cardOf(backend, "people.update", {
			id: String(id),
			firstName: "   ",
		});
		expect(card.records[0].values).toEqual({ firstName: "   " });
		expect(card.records[0].before).toEqual({ firstName: "Ada" });
	});
});
