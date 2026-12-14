import { convexTest, type TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { withAuthComponents } from "../../test-stubs/authComponents.ts";
import { api } from "../_generated/api";
import schema from "../schema.ts";

// convex-test wants module paths from convex/. The glob from this folder
// reaches the rest of convex/ (as "../x.ts") and this folder (as "./x.ts").
const modules = {
	...Object.fromEntries(
		Object.entries(import.meta.glob("../**/*.*s")).map(([path, load]) => [
			path.replace(/^\.\.\//, "./"),
			load,
		])
	),
	...Object.fromEntries(
		Object.entries(import.meta.glob("./*.*s")).map(([path, load]) => [
			path.replace(/^\.\//, "./cli/"),
			load,
		])
	),
};

const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);

type Backend = TestConvex<typeof schema>;

async function seedPerson(
	backend: Backend,
	email: string,
	firstName: string,
	lastName: string,
	tier: "board" | "member"
) {
	return backend.run((context) =>
		context.db.insert("people", {
			email,
			firstName,
			lastName,
			tier,
			stage: "active",
			stageSince: T0,
		})
	);
}

async function seedEvent(backend: Backend, name: string) {
	return backend.run((context) =>
		context.db.insert("events", {
			name,
			startsAt: T0,
			endsAt: T0 + 3_600_000,
			startsAtLocal: "2026-12-12T09:00:00+00:00[UTC]",
			endsAtLocal: "2026-12-12T10:00:00+00:00[UTC]",
			createdAt: T0,
		})
	);
}

/** A board member's CLI session: the CLI gate is open for the command. */
function asBoardCli(backend: Backend) {
	return backend.withIdentity({
		email: "board@example.com",
		client: "cli",
		sessionId: "s1",
	});
}

async function matchesOf(
	caller: ReturnType<Backend["withIdentity"]> | Backend,
	table: "people" | "events" | "perks" | "tasks" | "projects",
	name: string
) {
	const result = await resolveAs(caller, table, name);
	return result.matches;
}

function resolveAs(
	caller: ReturnType<Backend["withIdentity"]> | Backend,
	table: "people" | "events" | "perks" | "tasks" | "projects",
	name: string
) {
	return caller.query(api.cli.resolve.resolve, { table, name });
}

describe("cli resolve: names", () => {
	it("matches people by their display name, case-insensitively", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedPerson(
			backend,
			"board@example.com",
			"Test",
			"Board",
			"board"
		);
		await seedPerson(
			backend,
			"alan@example.com",
			"Alan",
			"Turing",
			"member"
		);
		await seedPerson(
			backend,
			"smith@example.com",
			"Alan",
			"Smith",
			"member"
		);
		await seedPerson(
			backend,
			"grace@example.com",
			"Grace",
			"Hopper",
			"member"
		);

		const result = await resolveAs(
			asBoardCli(backend),
			"people",
			"ALAN turing"
		);
		expect(result.matches.map((match) => match.label)).toEqual([
			"Alan Turing",
		]);
		const both = await resolveAs(asBoardCli(backend), "people", "alan");
		expect(both.matches.map((match) => match.label).sort()).toEqual([
			"Alan Smith",
			"Alan Turing",
		]);
	});

	it("puts an exact match before a partial one", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedPerson(
			backend,
			"board@example.com",
			"Test",
			"Board",
			"board"
		);
		await seedEvent(backend, "Quiz night");
		await seedEvent(backend, "Quiz");

		const result = await resolveAs(asBoardCli(backend), "events", "quiz");
		expect(result.matches.map((match) => match.label)).toEqual([
			"Quiz",
			"Quiz night",
		]);
		expect(result.matches.map((match) => match.exact)).toEqual([
			true,
			false,
		]);
	});

	it("flags a label exact when it equals the name after normalising, hyphens and case alike", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedPerson(
			backend,
			"board@example.com",
			"Test",
			"Board",
			"board"
		);
		await seedEvent(backend, "Jean-Pierre");
		await seedEvent(backend, "Jean-Pierre Party");

		const result = await resolveAs(
			asBoardCli(backend),
			"events",
			"jean pierre"
		);
		expect(result.matches).toEqual([
			{
				table: "events",
				id: expect.any(String) as string,
				label: "Jean-Pierre",
				exact: true,
			},
			{
				table: "events",
				id: expect.any(String) as string,
				label: "Jean-Pierre Party",
				exact: false,
			},
		]);
	});

	it("looks up each table by the field the app shows for it", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedPerson(
			backend,
			"board@example.com",
			"Test",
			"Board",
			"board"
		);
		await seedEvent(backend, "Open house");
		await backend.run(async (context) => {
			await context.db.insert("perks", {
				partner: "Acme",
				title: "Free desk",
				terms: "Terms",
				category: "cloud",
				createdAt: T0,
			});
			await context.db.insert("tasks", {
				title: "Fix the desk",
				status: "backlog",
				assigneeIds: [],
			});
			await context.db.insert("projects", { name: "Desk project" });
		});
		const caller = asBoardCli(backend);

		expect(await matchesOf(caller, "events", "open house")).toHaveLength(1);
		expect(await matchesOf(caller, "perks", "free desk")).toHaveLength(1);
		expect(await matchesOf(caller, "tasks", "fix the desk")).toHaveLength(
			1
		);
		expect(
			await matchesOf(caller, "projects", "desk project")
		).toHaveLength(1);
	});

	it("returns at most ten matches, and nothing for a blank name", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedPerson(
			backend,
			"board@example.com",
			"Test",
			"Board",
			"board"
		);
		for (let index = 1; index <= 12; index++)
			await seedEvent(backend, `Party ${String(index)}`);
		const caller = asBoardCli(backend);

		expect(await matchesOf(caller, "events", "party")).toHaveLength(10);
		expect(await resolveAs(caller, "events", "   ")).toEqual({
			matches: [],
		});
	});

	it("refuses a caller who cannot list the table, as the list query does", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedPerson(
			backend,
			"board@example.com",
			"Test",
			"Board",
			"board"
		);
		await seedPerson(
			backend,
			"alan@example.com",
			"Alan",
			"Turing",
			"member"
		);
		await seedEvent(backend, "Open house");
		const member = backend.withIdentity({ email: "alan@example.com" });

		// Members is a board tab: a member cannot list people.
		await expect(resolveAs(member, "people", "alan")).rejects.toMatchObject(
			{
				data: { code: "Forbidden" },
			}
		);
		// Tasks is core and board: a member cannot list tasks.
		await expect(
			resolveAs(member, "tasks", "anything")
		).rejects.toMatchObject({
			data: { code: "Forbidden" },
		});
		// Events is community-wide: a member can list them, so the control passes.
		expect(await matchesOf(member, "events", "open house")).toHaveLength(1);
	});

	it("refuses a signed-out caller", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedEvent(backend, "Open house");
		await expect(
			resolveAs(backend, "events", "open house")
		).rejects.toMatchObject({
			data: { code: "NotAuthenticated" },
		});
	});

	it("matches a hyphenated name as typed, and a name with hyphens or spaces alike", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedPerson(
			backend,
			"board@example.com",
			"Test",
			"Board",
			"board"
		);
		await seedEvent(backend, "Jean-Pierre");
		const caller = asBoardCli(backend);

		const typed = await resolveAs(caller, "events", "Jean-Pierre");
		expect(typed.matches.map((match) => match.label)).toEqual([
			"Jean-Pierre",
		]);
		const spaced = await resolveAs(caller, "events", "jean pierre");
		expect(spaced.matches.map((match) => match.label)).toEqual([
			"Jean-Pierre",
		]);
	});

	it("returns the row an id names, whatever the id's length, flagged exact", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedPerson(
			backend,
			"board@example.com",
			"Test",
			"Board",
			"board"
		);
		const eventId = await seedEvent(backend, "Open house");
		const caller = asBoardCli(backend);

		expect(await resolveAs(caller, "events", eventId)).toEqual({
			matches: [
				{
					table: "events",
					id: eventId,
					label: "Open house",
					exact: true,
				},
			],
		});
		// Not a real id, so it is looked up as a name, and no event has that name.
		expect(
			await resolveAs(caller, "events", eventId.padEnd(40, "x"))
		).toEqual({
			matches: [],
		});
	});
});

describe("cli resolve: rows the caller could list", () => {
	it("never returns a prospect, an unverified sign-up or a visitor", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedPerson(
			backend,
			"board@example.com",
			"Test",
			"Board",
			"board"
		);
		await backend.run(async (context) => {
			await context.db.insert("people", {
				email: "pat@example.com",
				firstName: "Pat",
				lastName: "Prospect",
				tier: "prospect",
				stage: "verified",
				stageSince: T0,
			});
			await context.db.insert("people", {
				email: "sam@example.com",
				firstName: "Sam",
				lastName: "Signup",
				tier: "prospect",
				stage: "unverified",
				stageSince: T0,
			});
			await context.db.insert("people", {
				email: "vic@example.com",
				firstName: "Vic",
				lastName: "Visitor",
				tier: "visitor",
				stage: "unverified",
				stageSince: T0,
			});
		});
		const caller = asBoardCli(backend);

		expect(await resolveAs(caller, "people", "pat")).toEqual({
			matches: [],
		});
		expect(await resolveAs(caller, "people", "sam")).toEqual({
			matches: [],
		});
		expect(await resolveAs(caller, "people", "vic")).toEqual({
			matches: [],
		});
		expect(await matchesOf(caller, "people", "test board")).toHaveLength(1);
	});

	it("hides an expired perk from a non-manager and shows it to a manager", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedPerson(
			backend,
			"board@example.com",
			"Test",
			"Board",
			"board"
		);
		await seedPerson(
			backend,
			"alan@example.com",
			"Alan",
			"Turing",
			"member"
		);
		await backend.run((context) =>
			context.db.insert("perks", {
				partner: "Acme",
				title: "Old gym",
				terms: "Terms",
				category: "cloud",
				validUntil: "2020-01-01",
				createdAt: T0,
			})
		);

		const member = backend.withIdentity({ email: "alan@example.com" });
		expect(await resolveAs(member, "perks", "old gym")).toEqual({
			matches: [],
		});
		expect(
			await matchesOf(asBoardCli(backend), "perks", "old gym")
		).toHaveLength(1);
	});

	it("shows a non-manager an expired perk they have an open request on", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedPerson(
			backend,
			"board@example.com",
			"Test",
			"Board",
			"board"
		);
		const alan = await seedPerson(
			backend,
			"alan@example.com",
			"Alan",
			"Turing",
			"member"
		);
		await backend.run(async (context) => {
			const perkId = await context.db.insert("perks", {
				partner: "Acme",
				title: "Old gym",
				terms: "Terms",
				category: "cloud",
				validUntil: "2020-01-01",
				createdAt: T0,
			});
			await context.db.insert("perkRequests", {
				perkId,
				personId: alan,
				requestedAt: T0,
				status: "requested",
				statusAt: T0,
			});
		});

		const member = backend.withIdentity({ email: "alan@example.com" });
		expect(await matchesOf(member, "perks", "old gym")).toHaveLength(1);
	});
});

describe("cli labels: the names of ids a write touched", () => {
	it("answers the label of each id the caller may list, and leaves out the rest", async () => {
		const backend = withAuthComponents(convexTest(schema, modules));
		await seedPerson(
			backend,
			"board@example.com",
			"Test",
			"Board",
			"board"
		);
		const alan = await seedPerson(
			backend,
			"alan@example.com",
			"Alan",
			"Example",
			"member"
		);
		const quiz = await seedEvent(backend, "Quiz night");
		const caller = asBoardCli(backend);

		// The people table: Alan is named, the event id is not a person and is left out.
		expect(
			await caller.query(api.cli.resolve.labels, {
				table: "people",
				ids: [alan, quiz],
			})
		).toEqual({ labels: [{ id: alan, label: "Alan Example" }] });
	});
});
