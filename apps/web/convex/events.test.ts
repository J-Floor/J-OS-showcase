/* tsgolint-disable no-deprecated -- two tests build a legacy slide on purpose, to pin how a slide and an event picture share a blob */
import { parseAbsolute } from "@internationalized/date";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";

import { activityRows, rowsAfter } from "../test-stubs/activityRows.ts";
import { scheduledJobs } from "../test-stubs/scheduledJobs.ts";
import { someoneIn } from "../test-stubs/someoneIn.ts";

import { api, internal } from "./_generated/api";
import {
	SITE_TIMEZONE,
	utcFromLocal,
	zonedDate,
	zonedLocalFromEpoch,
	zonedTime,
} from "./lib/time.ts";
import { EVENT_LINK_MAX } from "./lib/validate.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

const eventInput = {
	name: "Hackathon Demo Night",
	startsAtLocal: "2026-10-01T18:00:00+02:00[Europe/Zurich]",
	endsAtLocal: "2026-10-01T22:00:00+02:00[Europe/Zurich]",
};

/** A zoned IXDTF Local string for an arbitrary epoch, for boundary tests. */
function localFromEpoch(ms: number): string {
	return parseAbsolute(new Date(ms).toISOString(), SITE_TIMEZONE).toString();
}

describe("createEvent", () => {
	it("rejects a non-board caller", async () => {
		const backend = convexTest(schema, modules);
		const asMember = await someoneIn("member").signsInTo(backend);
		await expect(
			asMember.mutation(api.events.createEvent, eventInput)
		).rejects.toThrow();
	});

	it("stores name/dates with the caller as createdBy", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const doc = await backend.run(async (context) =>
			context.db.get(eventId)
		);
		expect(doc?.name).toBe(eventInput.name);
		expect(doc?.startsAt).toBe(utcFromLocal(eventInput.startsAtLocal));
		expect(doc?.endsAt).toBe(utcFromLocal(eventInput.endsAtLocal));
		expect(doc?.createdBy).toBe(board.id);
		expect(doc?.createdAt).toEqual(expect.any(Number));
	});

	it("stores the description trimmed, a blank one as absent, and refuses one too long", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const trimmed = await board.mutation(api.events.createEvent, {
			...eventInput,
			description: "  Opening night  ",
		});
		const blank = await board.mutation(api.events.createEvent, {
			...eventInput,
			description: "   ",
		});
		const [trimmedRow, blankRow] = await backend.run(async (context) => [
			await context.db.get(trimmed),
			await context.db.get(blank),
		]);
		expect(trimmedRow?.description).toBe("Opening night");
		expect(blankRow?.description).toBeUndefined();
		await expect(
			board.mutation(api.events.createEvent, {
				...eventInput,
				description: "x".repeat(1001),
			})
		).toBeRefusedAs("FieldTooLong");
	});

	it("stores IXDTF local + derived cached epoch", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const id = await board.mutation(api.events.createEvent, {
			name: "Demo",
			startsAtLocal: "2026-09-20T00:01:00+02:00[Europe/Zurich]",
			endsAtLocal: "2026-09-20T23:59:00+02:00[Europe/Zurich]",
		});
		const row = await backend.run((context) => context.db.get(id));
		// Assert the cached epoch is the Zurich instant.
		expect(row!.startsAt).toBe(
			new Date("2026-09-19T22:01:00.000Z").getTime()
		);
		expect(row!.endsAt).toBe(
			new Date("2026-09-20T21:59:00.000Z").getTime()
		);
		// Assert the stored IXDTF via accessors, NOT string-equality (toString
		// formatting is a lib detail; @internationalized/date emits ":SS" seconds).
		expect(zonedDate(row!.startsAtLocal)).toBe("2026-09-20");
		expect(zonedTime(row!.startsAtLocal)).toBe("00:01");
		expect(utcFromLocal(row!.startsAtLocal)).toBe(row!.startsAt);
	});

	it("rejects starts after ends", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await expect(
			board.mutation(api.events.createEvent, {
				name: "Backwards",
				startsAtLocal: "2026-10-01T22:01:00+02:00[Europe/Zurich]",
				endsAtLocal: eventInput.endsAtLocal,
			})
		).toBeRefusedAs("EventStartAfterEnd");
	});

	it("rejects a non-Europe/Zurich embedded zone on startsAtLocal", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await expect(
			board.mutation(api.events.createEvent, {
				name: "Wrong Zone",
				startsAtLocal: "2026-10-01T09:00:00-07:00[America/Los_Angeles]",
				endsAtLocal: eventInput.endsAtLocal,
			})
		).toBeRefusedAs("EventTimesNotInSiteZone");
	});

	it("rejects a non-Europe/Zurich embedded zone on endsAtLocal", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await expect(
			board.mutation(api.events.createEvent, {
				name: "Wrong Zone",
				startsAtLocal: eventInput.startsAtLocal,
				endsAtLocal: "2026-10-01T15:00:00-07:00[America/Los_Angeles]",
			})
		).toBeRefusedAs("EventTimesNotInSiteZone");
	});

	it("rejects a local time with no embedded zone", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await expect(
			board.mutation(api.events.createEvent, {
				name: "No Zone",
				startsAtLocal: "2026-10-01T09:00:00+02:00",
				endsAtLocal: eventInput.endsAtLocal,
			})
		).toBeRefusedAs("InvalidZonedValue");
	});

	it("accepts an Europe/Zurich embedded zone (still works)", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const doc = await backend.run(async (context) =>
			context.db.get(eventId)
		);
		expect(doc?.name).toBe(eventInput.name);
	});
});

describe("listEvents", () => {
	it("lets any entitled member see the list (view is granted to guests+)", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await board.mutation(api.events.createEvent, eventInput);
		const asMember = await someoneIn("member").signsInTo(backend);
		const all = await asMember.query(api.events.listEvents, {});
		expect(all).toHaveLength(1);
		expect(all[0].name).toBe(eventInput.name);
	});

	it("rejects a signed-in identity with no person row", async () => {
		const backend = convexTest(schema, modules);
		const asStranger = backend.withIdentity({
			email: "nobody@example.com",
		});
		await expect(asStranger.query(api.events.listEvents, {})).toBeRefusedAs(
			"Forbidden"
		);
	});

	it("returns events newest first", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const firstId = await board.mutation(api.events.createEvent, {
			...eventInput,
			name: "Older",
		});
		await backend.run(async (context) =>
			context.db.patch(firstId, { createdAt: Date.now() - 1000 })
		);
		const secondId = await board.mutation(api.events.createEvent, {
			...eventInput,
			name: "Newer",
		});
		const all = await board.query(api.events.listEvents, {});
		expect(all.map((event) => event._id)).toEqual([secondId, firstId]);
	});
});

describe("deleteEvent", () => {
	it("rejects a non-board caller", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const asMember = await someoneIn("member").signsInTo(backend);
		await expect(
			asMember.mutation(api.events.deleteEvent, { eventId })
		).rejects.toThrow();
	});

	it("deletes the event immediately and schedules the attendance purge", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await backend.run((context) =>
			context.db.insert("eventAttendance", {
				personId: board.id,
				eventId,
				confirmedAt: Date.now(),
			})
		);
		expect(
			await backend.run((context) =>
				context.db.query("eventAttendance").collect()
			)
		).toHaveLength(1);

		await board.mutation(api.events.deleteEvent, { eventId });

		// The event itself is gone synchronously.
		const result = await backend.query(api.events.getEventPublic, {
			eventId,
		});
		expect(result).toBeNull();

		// convex-test never runs scheduled functions — it only records them at
		// enqueue time. Assert the purge job's name AND args are exactly right;
		// asserting merely "a job exists" wouldn't catch scheduling the wrong
		// function or the wrong eventId.
		const jobs = await scheduledJobs(backend);
		expect(jobs).toHaveLength(1);
		expect(jobs[0].name).toBe("events:purgeEventAttendance");
		expect(jobs[0].args).toEqual([{ eventId }]);

		// The attendance row is NOT purged synchronously — that's the point of
		// the scheduled batch. It's still there until the job runs.
		expect(
			await backend.run((context) =>
				context.db.query("eventAttendance").collect()
			)
		).toHaveLength(1);
	});
});

describe("purgeEventAttendance", () => {
	it("deletes an event's attendance rows in a bounded batch", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await backend.run(async (context) => {
			for (let index = 0; index < 3; index++) {
				await context.db.insert("eventAttendance", {
					personId: board.id,
					eventId,
					confirmedAt: Date.now(),
				});
			}
		});
		expect(
			await backend.run((context) =>
				context.db.query("eventAttendance").collect()
			)
		).toHaveLength(3);

		await backend.mutation(internal.events.purgeEventAttendance, {
			eventId,
		});

		expect(
			await backend.run((context) =>
				context.db.query("eventAttendance").collect()
			)
		).toEqual([]);
	});
});

describe("updateEvent", () => {
	it("rejects a non-board caller", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const asMember = await someoneIn("member").signsInTo(backend);
		await expect(
			asMember.mutation(api.events.updateEvent, {
				eventId,
				name: "Hijacked",
			})
		).rejects.toThrow();
	});

	it("patches only the name, leaving dates unchanged", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await board.mutation(api.events.updateEvent, {
			eventId,
			name: "Renamed Demo Night",
		});
		const doc = await backend.run(async (context) =>
			context.db.get(eventId)
		);
		expect(doc?.name).toBe("Renamed Demo Night");
		expect(doc?.startsAt).toBe(utcFromLocal(eventInput.startsAtLocal));
		expect(doc?.endsAt).toBe(utcFromLocal(eventInput.endsAtLocal));
		// Convex's `db.patch` treats an explicit `key: undefined` as "delete the
		// field" — so these must round-trip to the ORIGINAL strings, not merely
		// stay non-null. A handler that regressed to always sending
		// `endsAtLocal: fields.endsAtLocal` (undefined here) would silently wipe
		// this row's *Local and still pass an assertion that only checks
		// toBeDefined()/not-undefined.
		expect(doc?.startsAtLocal).toBe(eventInput.startsAtLocal);
		expect(doc?.endsAtLocal).toBe(eventInput.endsAtLocal);
	});

	it("patches startsAtLocal and endsAtLocal, leaving the name unchanged", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const newStartsAtLocal = "2026-11-01T18:00:00+01:00[Europe/Zurich]";
		const newEndsAtLocal = "2026-11-01T22:00:00+01:00[Europe/Zurich]";
		await board.mutation(api.events.updateEvent, {
			eventId,
			startsAtLocal: newStartsAtLocal,
			endsAtLocal: newEndsAtLocal,
		});
		const doc = await backend.run(async (context) =>
			context.db.get(eventId)
		);
		expect(doc?.name).toBe(eventInput.name);
		expect(doc?.startsAt).toBe(utcFromLocal(newStartsAtLocal));
		expect(doc?.endsAt).toBe(utcFromLocal(newEndsAtLocal));
		expect(zonedDate(doc!.startsAtLocal)).toBe("2026-11-01");
		expect(zonedTime(doc!.startsAtLocal)).toBe("18:00");
		expect(zonedDate(doc!.endsAtLocal)).toBe("2026-11-01");
		expect(zonedTime(doc!.endsAtLocal)).toBe("22:00");
	});

	it("rejects a blank name (leaves the event labelled)", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await expect(
			board.mutation(api.events.updateEvent, { eventId, name: "   " })
		).toBeRefusedAs("EventNameRequired");
		const doc = await backend.run(async (context) =>
			context.db.get(eventId)
		);
		expect(doc?.name).toBe(eventInput.name);
	});

	it("rejects a lone Starts edit that would invert the interval", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		// Move Starts to after the existing Ends — must be rejected, not stored.
		await expect(
			board.mutation(api.events.updateEvent, {
				eventId,
				startsAtLocal: "2026-10-01T22:01:00+02:00[Europe/Zurich]",
			})
		).toBeRefusedAs("EventStartAfterEnd");
		const doc = await backend.run(async (context) =>
			context.db.get(eventId)
		);
		expect(doc?.startsAt).toBe(utcFromLocal(eventInput.startsAtLocal));
		// The mutation stores the client string verbatim (no toString()
		// round-trip), so a plain equality check is safe here.
		expect(doc?.startsAtLocal).toBe(eventInput.startsAtLocal);
	});

	it("supplying only startsAtLocal updates just the start fields, leaving endsAtLocal as it was", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		// A row inserted directly (bypassing createEvent), with *Local derived
		// from its own epochs (required by the schema).
		const legacyStartsAt = utcFromLocal(eventInput.startsAtLocal);
		const legacyEndsAt = utcFromLocal(eventInput.endsAtLocal);
		const legacyEndsAtLocal = zonedLocalFromEpoch(
			legacyEndsAt,
			SITE_TIMEZONE
		);
		const eventId = await backend.run((context) =>
			context.db.insert("events", {
				name: "Legacy Event",
				startsAt: legacyStartsAt,
				startsAtLocal: zonedLocalFromEpoch(
					legacyStartsAt,
					SITE_TIMEZONE
				),
				endsAt: legacyEndsAt,
				endsAtLocal: legacyEndsAtLocal,
				createdBy: board.id,
				createdAt: Date.now(),
			})
		);
		// Must stay before the existing (untouched) endsAt, which is
		// eventInput's 2026-10-01T22:00 Zurich.
		const newStartsAtLocal = "2026-09-25T09:00:00+02:00[Europe/Zurich]";
		await board.mutation(api.events.updateEvent, {
			eventId,
			startsAtLocal: newStartsAtLocal,
		});
		const doc = await backend.run((context) => context.db.get(eventId));
		expect(doc?.startsAtLocal).toBe(newStartsAtLocal);
		expect(doc?.startsAt).toBe(utcFromLocal(newStartsAtLocal));
		// endsAtLocal was not supplied, so it stays exactly as it was.
		expect(doc?.endsAtLocal).toBe(legacyEndsAtLocal);
		expect(doc?.endsAt).toBe(legacyEndsAt);
	});

	it("supplying only startsAtLocal on an already-migrated row leaves endsAtLocal DEFINED and unchanged", async () => {
		// Convex's `db.patch` treats an explicit `key: undefined` as "delete the
		// field" (not "leave it alone") — the legacy-row variant above can't
		// distinguish "handler didn't touch endsAtLocal" from "handler wrote
		// endsAtLocal: undefined", because it's undefined either way. Starting
		// from a row where endsAtLocal is a real string closes that gap: if the
		// handler ever regressed to always sending `endsAtLocal:
		// fields.endsAtLocal`, this row's *Local would be wiped and this
		// assertion would catch it.
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const newStartsAtLocal = "2026-09-25T09:00:00+02:00[Europe/Zurich]";
		await board.mutation(api.events.updateEvent, {
			eventId,
			startsAtLocal: newStartsAtLocal,
		});
		const doc = await backend.run((context) => context.db.get(eventId));
		expect(doc?.startsAtLocal).toBe(newStartsAtLocal);
		expect(doc?.startsAt).toBe(utcFromLocal(newStartsAtLocal));
		expect(doc?.endsAtLocal).toBe(eventInput.endsAtLocal);
		expect(doc?.endsAt).toBe(utcFromLocal(eventInput.endsAtLocal));
	});

	it("accepts an edit when both *Local are supplied", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const startsAt = utcFromLocal(eventInput.startsAtLocal);
		const endsAt = utcFromLocal(eventInput.endsAtLocal);
		const eventId = await backend.run((context) =>
			context.db.insert("events", {
				name: "Legacy Event",
				startsAt,
				startsAtLocal: zonedLocalFromEpoch(startsAt, SITE_TIMEZONE),
				endsAt,
				endsAtLocal: zonedLocalFromEpoch(endsAt, SITE_TIMEZONE),
				createdBy: board.id,
				createdAt: Date.now(),
			})
		);
		await board.mutation(api.events.updateEvent, {
			eventId,
			startsAtLocal: eventInput.startsAtLocal,
			endsAtLocal: eventInput.endsAtLocal,
		});
		const doc = await backend.run((context) => context.db.get(eventId));
		expect(doc?.startsAtLocal).toBe(eventInput.startsAtLocal);
		expect(doc?.endsAtLocal).toBe(eventInput.endsAtLocal);
	});

	it("rejects a non-Europe/Zurich embedded zone on a supplied startsAtLocal", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await expect(
			board.mutation(api.events.updateEvent, {
				eventId,
				startsAtLocal: "2026-10-01T09:00:00-07:00[America/Los_Angeles]",
			})
		).toBeRefusedAs("EventTimesNotInSiteZone");
	});

	it("rejects a non-Europe/Zurich embedded zone on a supplied endsAtLocal", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await expect(
			board.mutation(api.events.updateEvent, {
				eventId,
				endsAtLocal: "2026-10-01T15:00:00-07:00[America/Los_Angeles]",
			})
		).toBeRefusedAs("EventTimesNotInSiteZone");
	});

	it("accepts an Europe/Zurich embedded zone on update (still works)", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		// Before eventInput's existing endsAtLocal (2026-10-01T22:00 Zurich).
		const newStartsAtLocal = "2026-10-01T19:00:00+02:00[Europe/Zurich]";
		await board.mutation(api.events.updateEvent, {
			eventId,
			startsAtLocal: newStartsAtLocal,
		});
		const doc = await backend.run((context) => context.db.get(eventId));
		expect(doc?.startsAtLocal).toBe(newStartsAtLocal);
	});
});

describe("listEventAttendees", () => {
	it("rejects a non-board caller", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const asMember = await someoneIn("member").signsInTo(backend);
		await expect(
			asMember.query(api.events.listEventAttendees, { eventId })
		).rejects.toThrow();
	});

	it("resolves attendees to name/email/confirmedAt, newest first", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const alice = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "alice@example.com",
				firstName: "Alice",
				lastName: "Anders",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			})
		);
		const bob = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "bob@example.com",
				firstName: "Bob",
				lastName: "Baker",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			})
		);
		const earlier = Date.now() - 1000;
		const later = Date.now();
		await backend.run(async (context) => {
			await context.db.insert("eventAttendance", {
				personId: alice,
				eventId,
				confirmedAt: earlier,
			});
			await context.db.insert("eventAttendance", {
				personId: bob,
				eventId,
				confirmedAt: later,
			});
		});

		const attendees = await board.query(api.events.listEventAttendees, {
			eventId,
		});

		expect(attendees).toEqual([
			{
				personId: bob,
				name: "Bob Baker",
				email: "bob@example.com",
				confirmedAt: later,
			},
			{
				personId: alice,
				name: "Alice Anders",
				email: "alice@example.com",
				confirmedAt: earlier,
			},
		]);
	});

	it("skips an attendance row whose person no longer exists", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const ghost = await backend.run(async (context) =>
			context.db.insert("people", {
				email: "ghost@example.com",
				firstName: "Ghost",
				lastName: "Gone",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			})
		);
		await backend.run(async (context) =>
			context.db.insert("eventAttendance", {
				personId: ghost,
				eventId,
				confirmedAt: Date.now(),
			})
		);
		await backend.run(async (context) => context.db.delete(ghost));

		const attendees = await board.query(api.events.listEventAttendees, {
			eventId,
		});
		expect(attendees).toEqual([]);
	});
});

describe("getEventPublic", () => {
	it("returns name, dates (epoch + zoned), and ended, unauthenticated", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		// Dated relative to now, so `ended: false` holds whatever day this
		// runs. eventInput's fixed date passed on 2026-10-01 and turned this red.
		const now = Date.now();
		const upcoming = {
			name: eventInput.name,
			startsAtLocal: localFromEpoch(now + 86_400_000),
			endsAtLocal: localFromEpoch(now + 2 * 86_400_000),
		};
		const eventId = await board.mutation(api.events.createEvent, upcoming);
		const result = await backend.query(api.events.getEventPublic, {
			eventId,
		});
		expect(result).toEqual({
			name: upcoming.name,
			startsAt: utcFromLocal(upcoming.startsAtLocal),
			endsAt: utcFromLocal(upcoming.endsAtLocal),
			startsAtLocal: upcoming.startsAtLocal,
			endsAtLocal: upcoming.endsAtLocal,
			ended: false,
		});
		expect(
			Object.keys(result ?? {}).sort((first, second) =>
				first.localeCompare(second)
			)
		).toEqual(
			[
				"ended",
				"endsAt",
				"endsAtLocal",
				"name",
				"startsAt",
				"startsAtLocal",
			].sort((first, second) => first.localeCompare(second))
		);
	});

	it("returns null for a missing event", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await backend.run(async (context) => context.db.delete(eventId));
		const result = await backend.query(api.events.getEventPublic, {
			eventId,
		});
		expect(result).toBeNull();
	});

	it("ended is false for an event whose endsAt is still in the future (boundary: now + 100000)", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(api.events.createEvent, {
			name: "Still Open",
			startsAtLocal: localFromEpoch(Date.now()),
			endsAtLocal: localFromEpoch(Date.now() + 100_000),
		});
		const result = await backend.query(api.events.getEventPublic, {
			eventId,
		});
		expect(result?.ended).toBe(false);
	});

	it("ended is true for an event whose endsAt is in the past (boundary: now - 1000)", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(api.events.createEvent, {
			name: "Already Over",
			startsAtLocal: localFromEpoch(Date.now() - 200_000),
			endsAtLocal: localFromEpoch(Date.now() - 1000),
		});
		const result = await backend.query(api.events.getEventPublic, {
			eventId,
		});
		expect(result?.ended).toBe(true);
	});
});

describe("event name length cap", () => {
	it("createEvent and updateEvent reject a 201-char name", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const message = /FieldTooLong/;
		await expect(
			board.mutation(api.events.createEvent, {
				...eventInput,
				name: "n".repeat(201),
			})
		).rejects.toThrow(message);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await expect(
			board.mutation(api.events.updateEvent, {
				eventId,
				name: "n".repeat(201),
			})
		).rejects.toThrow(message);
	});
});

describe("updateEvent on a vanished event", () => {
	it("is EventNotFound", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await backend.run((context) => context.db.delete(eventId));
		await expect(
			board.mutation(api.events.updateEvent, { eventId, name: "Gone" })
		).toBeRefusedAs("EventNotFound");
	});
});

describe("event TV fields", () => {
	it("stores description, showOnTv and a cutoff from a zoned local", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await board.mutation(api.events.updateEvent, {
			eventId,
			description: "Demos and drinks.",
			showOnTv: true,
			tvUntilLocal: "2026-10-03T12:00:00+02:00[Europe/Zurich]",
		});
		const row = await backend.run((context) => context.db.get(eventId));
		expect(row?.description).toBe("Demos and drinks.");
		expect(row?.showOnTv).toBe(true);
		// 12:00 Zurich (CEST, UTC+2) is 10:00 UTC
		expect(row?.tvUntil).toBe(Date.UTC(2026, 9, 3, 10));
	});
	it("resets the cutoff with null", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await board.mutation(api.events.updateEvent, {
			eventId,
			tvUntilLocal: "2026-10-03T12:00:00+02:00[Europe/Zurich]",
		});
		const before = await backend.run((context) => context.db.get(eventId));
		expect(before?.tvUntil).toBeDefined();
		await board.mutation(api.events.updateEvent, {
			eventId,
			tvUntilLocal: null,
		});
		const row = await backend.run((context) => context.db.get(eventId));
		expect(row?.tvUntil).toBeUndefined();
	});
	it("refuses a cutoff in another zone", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await expect(
			board.mutation(api.events.updateEvent, {
				eventId,
				tvUntilLocal: "2026-10-03T12:00:00-07:00[America/Los_Angeles]",
			})
		).toBeRefusedAs("EventTimesNotInSiteZone");
	});
	it("refuses a non-board caller", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const asMember = await someoneIn("member").signsInTo(backend);
		await expect(
			asMember.mutation(api.events.updateEvent, {
				eventId,
				showOnTv: true,
			})
		).toBeRefusedAs("Forbidden");
	});
	it("clears the description with an empty or blank string", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		for (const blank of ["", "   "]) {
			await board.mutation(api.events.updateEvent, {
				eventId,
				description: "Demos and drinks.",
			});
			await board.mutation(api.events.updateEvent, {
				eventId,
				description: blank,
			});
			const row = await backend.run((context) => context.db.get(eventId));
			expect(row?.description).toBeUndefined();
		}
	});
});

async function seedEvent() {
	const backend = convexTest(schema, modules);
	const board = await someoneIn("board").signsInTo(backend);
	const eventId = await board.mutation(api.events.createEvent, eventInput);
	return { backend, board, eventId };
}

describe("event link", () => {
	it("stores the link normalised and clears it with null", async () => {
		const { backend, board, eventId } = await seedEvent();
		await board.mutation(api.events.updateEvent, {
			eventId,
			link: "  example.com/demo-night ",
		});
		let row = await backend.run((context) => context.db.get(eventId));
		expect(row?.link).toBe("https://example.com/demo-night");
		await board.mutation(api.events.updateEvent, {
			eventId,
			link: null,
		});
		row = await backend.run((context) => context.db.get(eventId));
		expect(row?.link).toBeUndefined();
	});
	it("clears the link with a blank string", async () => {
		const { backend, board, eventId } = await seedEvent();
		await board.mutation(api.events.updateEvent, {
			eventId,
			link: "https://example.com/e",
		});
		await board.mutation(api.events.updateEvent, {
			eventId,
			link: "   ",
		});
		const row = await backend.run((context) => context.db.get(eventId));
		expect(row?.link).toBeUndefined();
	});
	it("refuses a non-http link and an over-long one", async () => {
		const { board, eventId } = await seedEvent();
		await expect(
			board.mutation(api.events.updateEvent, {
				eventId,
				link: "javascript:alert(1)",
			})
		).toBeRefusedAs("LinkNotHttp");
		await expect(
			board.mutation(api.events.updateEvent, {
				eventId,
				link: `https://example.com/${"a".repeat(EVENT_LINK_MAX + 1)}`,
			})
		).toBeRefusedAs("LinkTooLong");
	});
	it("refuses a non-ASCII link that normalises beyond the cap", async () => {
		const { backend, board, eventId } = await seedEvent();
		await expect(
			board.mutation(api.events.updateEvent, {
				eventId,
				link: `example.com/?q=${"é".repeat(900)}x`,
			})
		).toBeRefusedAs("LinkTooLong");
		const row = await backend.run((context) => context.db.get(eventId));
		expect(row?.link).toBeUndefined();
	});
	it("stores a link just under the cap", async () => {
		const { backend, board, eventId } = await seedEvent();
		const prefix = "https://example.com/";
		const link = prefix + "a".repeat(EVENT_LINK_MAX - prefix.length);
		await board.mutation(api.events.updateEvent, { eventId, link });
		const row = await backend.run((context) => context.db.get(eventId));
		expect(row?.link).toBe(link);
	});
	it("refuses a non-board caller", async () => {
		const { backend, eventId } = await seedEvent();
		const asMember = await someoneIn("member").signsInTo(backend);
		await expect(
			asMember.mutation(api.events.updateEvent, {
				eventId,
				link: "https://example.com/e",
			})
		).toBeRefusedAs("Forbidden");
	});
	it("lists the link for the board only", async () => {
		const { backend, board, eventId } = await seedEvent();
		await board.mutation(api.events.updateEvent, {
			eventId,
			link: "https://example.com/e",
		});
		const asMember = await someoneIn("member").signsInTo(backend);
		const [forBoard] = await board.query(api.events.listEvents, {});
		const [forMember] = await asMember.query(api.events.listEvents, {});
		expect(forBoard.link).toBe("https://example.com/e");
		expect(forMember.link).toBeUndefined();
	});
	it("re-syncs the slide of an event on the TV when only the link changes", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout"] });
		const { backend, board, eventId } = await seedEvent();
		await backend.run((context) =>
			context.db.patch(eventId, { showOnTv: true })
		);
		expect(await pendingSyncs(backend)).toEqual([]);
		await board.mutation(api.events.updateEvent, {
			eventId,
			link: "https://example.com/e",
		});
		const jobs = await pendingSyncs(backend);
		expect(jobs.map((job): unknown => job.args)).toEqual([[{ eventId }]]);
	});
});

async function storeBlob(backend: ReturnType<typeof convexTest>, type: string) {
	return backend.run((context) =>
		context.storage.store(new Blob(["x"], { type }))
	);
}

describe("event picture", () => {
	it("attaches a valid image and deletes the old blob on replace", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const first = await storeBlob(backend, "image/png");
		const second = await storeBlob(backend, "image/png");
		await board.mutation(api.events.updateEvent, {
			eventId,
			pictureId: first,
		});
		await board.mutation(api.events.updateEvent, {
			eventId,
			pictureId: second,
		});
		const gone = await backend.run((context) =>
			context.storage.getUrl(first)
		);
		expect(gone).toBeNull();
		const url = await board.query(api.events.getEventPictureUrl, {
			eventId,
		});
		expect(url).not.toBeNull();
	});
	it("refuses a non-image blob and keeps the old picture", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const good = await storeBlob(backend, "image/png");
		await board.mutation(api.events.updateEvent, {
			eventId,
			pictureId: good,
		});
		const bad = await storeBlob(backend, "text/plain");
		await expect(
			board.mutation(api.events.updateEvent, {
				eventId,
				pictureId: bad,
			})
		).toBeRefusedAs("TvImageInvalid");
		expect(
			await backend.run((context) => context.storage.getUrl(good))
		).not.toBeNull();
		const row = await backend.run((context) => context.db.get(eventId));
		expect(row?.pictureId).toBe(good);
	});
	it("refuses a picture another event or a slide already holds", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const first = await board.mutation(api.events.createEvent, eventInput);
		const second = await board.mutation(api.events.createEvent, eventInput);
		const shared = await storeBlob(backend, "image/png");
		await board.mutation(api.events.updateEvent, {
			eventId: first,
			pictureId: shared,
		});
		await expect(
			board.mutation(api.events.updateEvent, {
				eventId: second,
				pictureId: shared,
			})
		).toBeRefusedAs("TvImageInvalid");
		const onSlide = await storeBlob(backend, "image/png");
		await board.mutation(api.tv.createSlide, {
			title: "S",
			kind: "image",
			fileId: onSlide,
		});
		await expect(
			board.mutation(api.events.updateEvent, {
				eventId: second,
				pictureId: onSlide,
			})
		).toBeRefusedAs("TvImageInvalid");
		// re-sending its own picture is a no-op, not a refusal
		await board.mutation(api.events.updateEvent, {
			eventId: first,
			pictureId: shared,
		});
		expect(
			await backend.run((context) => context.storage.getUrl(shared))
		).not.toBeNull();
	});
	it("does not wedge when the old blob has already vanished", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const old = await storeBlob(backend, "image/png");
		await board.mutation(api.events.updateEvent, {
			eventId,
			pictureId: old,
		});
		await backend.run((context) => context.storage.delete(old));
		const next = await storeBlob(backend, "image/png");
		await board.mutation(api.events.updateEvent, {
			eventId,
			pictureId: next,
		});
		await board.mutation(api.events.deleteEvent, { eventId });
		expect(
			await backend.run((context) => context.db.get(eventId))
		).toBeNull();
		expect(
			await backend.run((context) => context.storage.getUrl(next))
		).toBeNull();
	});
	it("removes the picture with null and on delete", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const file = await storeBlob(backend, "image/png");
		await board.mutation(api.events.updateEvent, {
			eventId,
			pictureId: file,
		});
		await board.mutation(api.events.updateEvent, {
			eventId,
			pictureId: null,
		});
		expect(
			await backend.run((context) => context.storage.getUrl(file))
		).toBeNull();
		const second = await storeBlob(backend, "image/png");
		await board.mutation(api.events.updateEvent, {
			eventId,
			pictureId: second,
		});
		await board.mutation(api.events.deleteEvent, { eventId });
		expect(
			await backend.run((context) => context.storage.getUrl(second))
		).toBeNull();
	});
	it("discards an unattached upload but keeps an attached one", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const held = await storeBlob(backend, "image/png");
		const loose = await storeBlob(backend, "image/png");
		await board.mutation(api.events.updateEvent, {
			eventId,
			pictureId: held,
		});
		await board.mutation(api.events.discardEventPictureUpload, {
			fileId: held,
		});
		await board.mutation(api.events.discardEventPictureUpload, {
			fileId: loose,
		});
		expect(
			await backend.run((context) => context.storage.getUrl(held))
		).not.toBeNull();
		expect(
			await backend.run((context) => context.storage.getUrl(loose))
		).toBeNull();
	});
	it("discarding a blob that is already gone does not throw", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const loose = await storeBlob(backend, "image/png");
		await board.mutation(api.events.discardEventPictureUpload, {
			fileId: loose,
		});
		await board.mutation(api.events.discardEventPictureUpload, {
			fileId: loose,
		});
		expect(
			await backend.run((context) => context.storage.getUrl(loose))
		).toBeNull();
	});
	it("a member can read the picture URL but cannot write or discard", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const asMember = await someoneIn("member").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const picture = await storeBlob(backend, "image/png");
		await board.mutation(api.events.updateEvent, {
			eventId,
			pictureId: picture,
		});
		expect(
			await asMember.query(api.events.getEventPictureUrl, { eventId })
		).not.toBeNull();
		await expect(
			asMember.mutation(api.events.updateEvent, {
				eventId,
				pictureId: null,
			})
		).rejects.toThrow();
		await expect(
			asMember.mutation(api.events.generateEventPictureUploadUrl, {})
		).rejects.toThrow();
		await expect(
			asMember.mutation(api.events.discardEventPictureUpload, {
				fileId: picture,
			})
		).rejects.toThrow();
	});
	it("discard leaves a blob a TV slide holds", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const file = await storeBlob(backend, "image/png");
		await board.mutation(api.tv.createSlide, {
			title: "S",
			kind: "image",
			fileId: file,
		});
		await board.mutation(api.events.discardEventPictureUpload, {
			fileId: file,
		});
		expect(
			await backend.run((context) => context.storage.getUrl(file))
		).not.toBeNull();
	});
});

async function pendingSyncs(backend: ReturnType<typeof convexTest>) {
	const jobs = await scheduledJobs(backend);
	return jobs.filter(
		(job) =>
			job.name === "tvEvents:syncEventSlide" &&
			job.state.kind === "pending"
	);
}

describe("events on the TV", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("schedules one sync for a burst of edits to an event on the TV", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout"] });
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await board.mutation(api.events.updateEvent, {
			eventId,
			showOnTv: true,
		});
		const editedAt = Date.now();
		await board.mutation(api.events.updateEvent, {
			eventId,
			name: "Pitch night",
		});
		const jobs = await pendingSyncs(backend);
		expect(jobs.map((job): unknown => job.args)).toEqual([[{ eventId }]]);
		// The sync waits out the burst: about five seconds after the last edit.
		expect(jobs[0].scheduledTime).toBeGreaterThanOrEqual(editedAt + 4_000);
		const row = await backend.run((context) => context.db.get(eventId));
		expect(row?.tvSyncJobId).toBe(jobs[0]._id);
	});

	it("schedules no sync for an event that never was on the TV", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout"] });
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await board.mutation(api.events.updateEvent, {
			eventId,
			name: "Pitch night",
		});
		expect(await pendingSyncs(backend)).toEqual([]);
	});

	it("schedules the sync that takes the event off when the switch goes off", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout"] });
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		// On the TV already, with no sync pending: only the switch going off can schedule one.
		await backend.run((context) =>
			context.db.patch(eventId, { showOnTv: true })
		);
		expect(await pendingSyncs(backend)).toEqual([]);
		await board.mutation(api.events.updateEvent, {
			eventId,
			showOnTv: false,
		});
		const jobs = await pendingSyncs(backend);
		expect(jobs.map((job): unknown => job.args)).toEqual([[{ eventId }]]);
	});

	it("deleting an event on the TV cancels its pending and transition syncs and syncs it at once", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout"] });
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		// Ahead of now, so the sync below schedules its start, end and cutoff jobs.
		const startsAt = Date.now() + 86_400_000;
		const eventId = await board.mutation(api.events.createEvent, {
			name: "Demo night",
			startsAtLocal: localFromEpoch(startsAt),
			endsAtLocal: localFromEpoch(startsAt + 3_600_000),
		});
		await board.mutation(api.events.updateEvent, {
			eventId,
			showOnTv: true,
		});
		await backend.mutation(internal.tvEvents.syncEventSlide, { eventId });
		// The edit's delayed sync plus three transitions.
		expect(await pendingSyncs(backend)).toHaveLength(4);
		await board.mutation(api.events.deleteEvent, { eventId });
		const jobs = await pendingSyncs(backend);
		expect(jobs.map((job): unknown => job.args)).toEqual([[{ eventId }]]);
		expect(jobs[0].scheduledTime).toBeLessThanOrEqual(Date.now());
	});
});

describe("event website flag", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("sets and clears showOnWebsite without touching name or times", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const before = await backend.run((context) => context.db.get(eventId));
		await board.mutation(api.events.updateEvent, {
			eventId,
			showOnWebsite: true,
		});
		const on = await backend.run((context) => context.db.get(eventId));
		expect(on?.showOnWebsite).toBe(true);
		expect(on?.name).toBe(before?.name);
		expect(on?.startsAt).toBe(before?.startsAt);
		expect(on?.endsAt).toBe(before?.endsAt);
		await board.mutation(api.events.updateEvent, {
			eventId,
			showOnWebsite: false,
		});
		const off = await backend.run((context) => context.db.get(eventId));
		expect(off?.showOnWebsite).toBe(false);
	});
	it("does not schedule a TV sync for the flag alone, even for an event on the TV", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout"] });
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		// On the TV already, with no sync pending.
		await backend.run((context) =>
			context.db.patch(eventId, { showOnTv: true })
		);
		await board.mutation(api.events.updateEvent, {
			eventId,
			showOnWebsite: true,
		});
		expect(await pendingSyncs(backend)).toEqual([]);
		// A real TV field change on the same event still schedules one.
		await board.mutation(api.events.updateEvent, {
			eventId,
			name: "Pitch night",
		});
		const jobs = await pendingSyncs(backend);
		expect(jobs.map((job): unknown => job.args)).toEqual([[{ eventId }]]);
	});
	it("still schedules a TV sync when the flag comes with a TV field", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout"] });
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await backend.run((context) =>
			context.db.patch(eventId, { showOnTv: true })
		);
		await board.mutation(api.events.updateEvent, {
			eventId,
			showOnWebsite: true,
			description: "Doors at seven",
		});
		const jobs = await pendingSyncs(backend);
		expect(jobs.map((job): unknown => job.args)).toEqual([[{ eventId }]]);
	});
	it("refuses a non-board member", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const asMember = await someoneIn("member").signsInTo(backend);
		await expect(
			asMember.mutation(api.events.updateEvent, {
				eventId,
				showOnWebsite: true,
			})
		).toBeRefusedAs("Forbidden");
		const row = await backend.run((context) => context.db.get(eventId));
		expect(row?.showOnWebsite).toBeUndefined();
	});
});

describe("listWebsiteEvents", () => {
	it("returns only ticked events, with public fields only", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const shown = await board.mutation(api.events.createEvent, {
			...eventInput,
			name: "Shown",
		});
		const onTv = await board.mutation(api.events.createEvent, {
			...eventInput,
			name: "On TV only",
		});
		const unticked = await board.mutation(api.events.createEvent, {
			...eventInput,
			name: "Unticked",
		});
		await board.mutation(api.events.updateEvent, {
			eventId: shown,
			description: "Demos and drinks.",
			link: "https://example.com/rsvp",
			showOnWebsite: true,
		});
		await backend.run(async (context) => {
			const pictureId = await context.storage.store(new Blob(["x"]));
			await context.db.patch(shown, { pictureId });
			await context.db.patch(onTv, { showOnTv: true });
			await context.db.patch(unticked, { showOnWebsite: false });
		});
		const list = await backend.query(internal.events.listWebsiteEvents, {});
		expect(list.map((event) => event.name)).toEqual(["Shown"]);
		expect(
			Object.keys(list[0] ?? {}).toSorted((first, second) =>
				first.localeCompare(second)
			)
		).toEqual(["description", "endsAt", "link", "name", "startsAt"]);
		expect(list[0]?.description).toBe("Demos and drinks.");
		expect(list[0]).not.toHaveProperty("pictureId");
	});
	it("lists the newest events first, so the cap drops the oldest", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		for (const name of ["First", "Second", "Third"]) {
			const eventId = await board.mutation(api.events.createEvent, {
				...eventInput,
				name,
			});
			await board.mutation(api.events.updateEvent, {
				eventId,
				showOnWebsite: true,
			});
		}
		const list = await backend.query(internal.events.listWebsiteEvents, {});
		expect(list.map((event) => event.name)).toEqual([
			"Third",
			"Second",
			"First",
		]);
	});
});

describe("updateEvent description clear", () => {
	it("a null description removes the description", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		await board.mutation(api.events.updateEvent, {
			eventId,
			description: "Bring a laptop",
		});
		await board.mutation(api.events.updateEvent, {
			eventId,
			description: null,
		});
		const doc = await backend.run(async (context) =>
			context.db.get(eventId)
		);
		expect("description" in (doc ?? {})).toBe(false);
	});
});

describe("createEvent text rules", () => {
	it("trims the name it stores", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(api.events.createEvent, {
			...eventInput,
			name: "  Padded Night  ",
		});
		const doc = await backend.run(async (context) =>
			context.db.get(eventId)
		);
		expect(doc?.name).toBe("Padded Night");
	});

	it("refuses a blank name and writes no event", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await expect(
			board.mutation(api.events.createEvent, {
				...eventInput,
				name: "   ",
			})
		).toBeRefusedAs("EventNameRequired");
		const rows = await backend.run(async (context) =>
			context.db.query("events").collect()
		);
		expect(rows).toEqual([]);
	});
});

/** Rows logged since `before` was read. */
describe("activity log", () => {
	it("createEvent logs one event.created row with the caller as actor", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const rows = await activityRows(backend);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			kind: "event.created",
			actorId: board.id,
			actor: "person",
			module: "events",
			entity: `events:${eventId}`,
			label: eventInput.name,
			details: { type: "none" },
		});
		expect(rows[0].personId).toBeUndefined();
		expect(rows[0].related).toBeUndefined();
	});

	it("updateEvent logs one field edit with its values for the name", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const before = await activityRows(backend);
		await board.mutation(api.events.updateEvent, {
			eventId,
			name: "Renamed Demo Night",
		});
		const fresh = await rowsAfter(backend, before);
		expect(fresh).toHaveLength(1);
		expect(fresh[0]).toMatchObject({
			kind: "event.updated",
			actorId: board.id,
			entity: `events:${eventId}`,
			label: "Renamed Demo Night",
			details: {
				type: "fieldEdit",
				field: "name",
				before: eventInput.name,
				after: "Renamed Demo Night",
			},
		});
	});

	it("updateEvent logs a description change as a field name with no values", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const before = await activityRows(backend);
		await board.mutation(api.events.updateEvent, {
			eventId,
			description: "Bring a laptop and a secret plan",
		});
		const fresh = await rowsAfter(backend, before);
		expect(fresh).toHaveLength(1);
		expect(fresh[0].details).toEqual({
			type: "fieldEdit",
			field: "description",
		});
		expect(JSON.stringify(fresh[0])).not.toContain("secret plan");
	});

	it("updateEvent with nothing changed logs no row", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const before = await activityRows(backend);
		await board.mutation(api.events.updateEvent, {
			eventId,
			name: eventInput.name,
		});
		expect(await activityRows(backend)).toHaveLength(before.length);
	});

	it("updateEvent with several changes logs one fields row naming each", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const before = await activityRows(backend);
		await board.mutation(api.events.updateEvent, {
			eventId,
			name: "Renamed Demo Night",
			description: "Notes",
		});
		const fresh = await rowsAfter(backend, before);
		expect(fresh).toHaveLength(1);
		expect(fresh[0].details).toEqual({
			type: "fields",
			fields: ["name", "description"],
		});
	});

	it("deleteEvent logs one event.deleted row", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const before = await activityRows(backend);
		await board.mutation(api.events.deleteEvent, { eventId });
		const fresh = await rowsAfter(backend, before);
		expect(fresh).toHaveLength(1);
		expect(fresh[0]).toMatchObject({
			kind: "event.deleted",
			actorId: board.id,
			entity: `events:${eventId}`,
			label: eventInput.name,
			details: { type: "none" },
		});
	});
	it("a lone Starts edit logs one fieldEdit with the epoch before and after", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const startBefore = await backend.run(async (context) =>
			context.db.get(eventId)
		);
		const before = await activityRows(backend);
		await board.mutation(api.events.updateEvent, {
			eventId,
			startsAtLocal: "2026-10-01T19:00:00+02:00[Europe/Zurich]",
		});
		const startAfter = await backend.run(async (context) =>
			context.db.get(eventId)
		);
		const fresh = await rowsAfter(backend, before);
		expect(fresh).toHaveLength(1);
		expect(fresh[0].details).toEqual({
			type: "fieldEdit",
			field: "startsAt",
			before: startBefore?.startsAt,
			after: startAfter?.startsAt,
		});
	});

	it("a Starts and Ends edit logs one fields row naming the two epochs", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		const eventId = await board.mutation(
			api.events.createEvent,
			eventInput
		);
		const before = await activityRows(backend);
		await board.mutation(api.events.updateEvent, {
			eventId,
			startsAtLocal: "2026-10-01T19:00:00+02:00[Europe/Zurich]",
			endsAtLocal: "2026-10-01T23:00:00+02:00[Europe/Zurich]",
		});
		const fresh = await rowsAfter(backend, before);
		expect(fresh).toHaveLength(1);
		expect(fresh[0].details).toEqual({
			type: "fields",
			fields: ["startsAt", "endsAt"],
		});
	});
});
