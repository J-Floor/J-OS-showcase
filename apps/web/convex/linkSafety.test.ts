import { convexTest, type TestConvex } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";

import { runAndCollectLogs } from "../test-stubs/runAndCollectLogs.ts";

import { api, internal } from "./_generated/api";
import { LINK_SOURCE_TABLES, MAX_URLS_PER_SOURCE } from "./lib/linkSources.ts";
import { MAX_URLS_PER_TEXT } from "./lib/safeUrl.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");
const ENDPOINT = "https://safebrowsing.googleapis.com/v4/threatMatches:find";
const LINK_A = "https://example.com/a";
const LINK_B = "https://example.org/b";
const DAY = 24 * 60 * 60 * 1000;

type Backend = TestConvex<typeof schema>;

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

async function seedBoard(backend: Backend) {
	const boardId = await backend.run((context) =>
		context.db.insert("people", {
			email: "boss@example.com",
			firstName: "Boss",
			lastName: "",
			tier: "board",
			stage: "active",
			stageSince: Date.now(),
		})
	);
	return {
		boardId,
		asBoard: backend.withIdentity({ email: "boss@example.com" }),
	};
}

async function makeEvent(
	asBoard: Awaited<ReturnType<typeof seedBoard>>["asBoard"]
) {
	return asBoard.mutation(api.events.createEvent, {
		name: "Demo",
		startsAtLocal: "2030-09-20T10:00:00+02:00[Europe/Zurich]",
		endsAtLocal: "2030-09-20T12:00:00+02:00[Europe/Zurich]",
	});
}

function rows(backend: Backend) {
	return backend.run(async (context) => ({
		refs: await context.db.query("linkRefs").collect(),
		verdicts: await context.db.query("linkVerdicts").collect(),
	}));
}

async function jobsNamed(backend: Backend, name: string) {
	const jobs = await backend.run((context) =>
		context.db.system.query("_scheduled_functions").collect()
	);
	return jobs.filter((job) => job.name === name);
}

function checkJobs(backend: Backend) {
	return jobsNamed(backend, "linkSafety:check");
}

function stubFetch(body: unknown, status = 200) {
	const fetchMock = vi.fn<
		(url: string, init: RequestInit) => Promise<Response>
	>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

async function verdictField(
	backend: Backend,
	url: string,
	field: "threat" | "checkedAt"
) {
	const row = await verdictOf(backend, url);
	return row?.[field];
}

function byText(left: string, right: string) {
	return left.localeCompare(right);
}

function verdictOf(backend: Backend, url: string) {
	return backend.run((context) =>
		context.db
			.query("linkVerdicts")
			.withIndex("by_url", (range) => range.eq("url", url))
			.first()
	);
}

async function pending(backend: Backend, url = LINK_A) {
	await backend.run((context) => context.db.insert("linkVerdicts", { url }));
}

async function seedVerdicts(backend: Backend) {
	await backend.run(async (context) => {
		await context.db.insert("linkVerdicts", {
			url: LINK_A,
			threat: "MALWARE",
			checkedAt: 1,
		});
		await context.db.insert("linkVerdicts", {
			url: LINK_B,
			checkedAt: 1,
		});
	});
	await seedBoard(backend);
}

async function seedPeople(backend: Backend) {
	return backend.run(async (context) => {
		const flagged = await context.db.insert("people", {
			email: "ada@example.com",
			firstName: "Ada",
			lastName: "",
			tier: "member",
			stage: "active",
			stageSince: 0,
			venture: {
				links: [
					{
						label: "",
						url: LINK_A,
						threat: "MALWARE",
						checkedAt: 5,
					},
				],
				description: `also ${LINK_B}`,
			},
		});
		const task = await context.db.insert("tasks", {
			title: "Task",
			description: `read ${LINK_B}`,
			status: "backlog",
			assigneeIds: [],
		});
		return { flagged, task };
	});
}

describe("link triggers", () => {
	it("an event's link and description create refs, pending verdicts and one check per url", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard } = await seedBoard(backend);
		const eventId = await makeEvent(asBoard);
		await asBoard.mutation(api.events.updateEvent, {
			eventId,
			link: LINK_A,
			description: `see ${LINK_B}`,
		});
		const { refs, verdicts } = await rows(backend);
		expect(
			refs
				.map((reference) => `${reference.url} ${reference.sourceId}`)
				.toSorted(byText)
		).toEqual([`${LINK_A} ${eventId}`, `${LINK_B} ${eventId}`]);
		expect(verdicts.map((row) => row.url).toSorted(byText)).toEqual([
			LINK_A,
			LINK_B,
		]);
		expect(verdicts.every((row) => row.checkedAt === undefined)).toBe(true);
		const jobs = await checkJobs(backend);
		expect(
			jobs
				.map((job) => (job.args[0] as { url: string }).url)
				.toSorted(byText)
		).toEqual([LINK_A, LINK_B]);
	});

	it("dropping a url from the text deletes its ref and verdict and keeps the rest", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard } = await seedBoard(backend);
		const eventId = await makeEvent(asBoard);
		await asBoard.mutation(api.events.updateEvent, {
			eventId,
			link: LINK_A,
			description: `see ${LINK_B}`,
		});
		await asBoard.mutation(api.events.updateEvent, {
			eventId,
			description: "nothing here",
		});
		const { refs, verdicts } = await rows(backend);
		expect(refs.map((reference) => reference.url)).toEqual([LINK_A]);
		expect(verdicts.map((row) => row.url)).toEqual([LINK_A]);
	});

	it("a url held by an event and a perk keeps its verdict until both are gone", async () => {
		const backend = convexTest(schema, modules);
		const { boardId, asBoard } = await seedBoard(backend);
		const eventId = await makeEvent(asBoard);
		await asBoard.mutation(api.events.updateEvent, {
			eventId,
			link: LINK_A,
		});
		const perkId = await asBoard.mutation(api.perks.createPerk, {
			partner: "Acme",
			title: "Deal",
			terms: "Terms apply.",
			category: "other",
			contactId: boardId,
			link: LINK_A,
		});
		const shared = await rows(backend);
		expect(shared.refs).toHaveLength(2);
		expect(shared.verdicts).toHaveLength(1);
		await asBoard.mutation(api.events.updateEvent, { eventId, link: null });
		const left = await rows(backend);
		expect(left.refs).toHaveLength(1);
		expect(left.verdicts).toHaveLength(1);
		await asBoard.mutation(api.perks.deletePerk, { perkId });
		expect(await rows(backend)).toEqual({ refs: [], verdicts: [] });
	});

	it("deleting the event removes its refs and any verdict left without one", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard } = await seedBoard(backend);
		const eventId = await makeEvent(asBoard);
		await asBoard.mutation(api.events.updateEvent, {
			eventId,
			link: LINK_A,
			description: `see ${LINK_B}`,
		});
		await asBoard.mutation(api.events.deleteEvent, { eventId });
		expect(await rows(backend)).toEqual({ refs: [], verdicts: [] });
	});

	it("a patch that changes no url writes no ref and schedules no check", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard } = await seedBoard(backend);
		const eventId = await makeEvent(asBoard);
		await asBoard.mutation(api.events.updateEvent, {
			eventId,
			link: LINK_A,
		});
		const before = await rows(backend);
		const jobsBefore = await checkJobs(backend);
		await asBoard.mutation(api.events.updateEvent, {
			eventId,
			name: "Renamed",
		});
		expect(await rows(backend)).toEqual(before);
		expect(await checkJobs(backend)).toHaveLength(jobsBefore.length);
	});

	it("a venture link saved through the own-profile mutation creates a ref and a check, and no threat write", async () => {
		const backend = convexTest(schema, modules);
		const personId = await backend.run((context) =>
			context.db.insert("people", {
				email: "mia@example.com",
				firstName: "Mia",
				lastName: "Chen",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
			})
		);
		await backend
			.withIdentity({ email: "mia@example.com" })
			.mutation(api.people.updateOwnProfile, {
				links: [{ label: "Site", url: LINK_A }],
			});
		const { refs, verdicts } = await rows(backend);
		expect(
			refs.map((reference) => [reference.url, reference.sourceId])
		).toEqual([[LINK_A, personId]]);
		expect(verdicts.map((row) => row.url)).toEqual([LINK_A]);
		expect(await checkJobs(backend)).toHaveLength(1);
		const person = await backend.run((context) => context.db.get(personId));
		expect(person?.venture?.links?.[0].threat).toBeUndefined();
		expect(person?.venture?.links?.[0].checkedAt).toBeUndefined();
	});
});

describe("whole-field urls are tracked exactly as stored", () => {
	const ODD = "https://example.com/a.";

	async function seedOdd(backend: Backend) {
		const { boardId, asBoard } = await seedBoard(backend);
		await asBoard.mutation(api.perks.createPerk, {
			partner: "Acme",
			title: "Deal",
			terms: "Terms apply.",
			category: "other",
			contactId: boardId,
			link: ODD,
		});
		const personId = await backend.run((context) =>
			context.db.insert("people", {
				email: "mia@example.com",
				firstName: "Mia",
				lastName: "Chen",
				tier: "member",
				stage: "active",
				stageSince: Date.now(),
				venture: {
					links: [
						{
							label: "",
							url: "https://example.org/b)",
							threat: "MALWARE",
							checkedAt: 7,
						},
					],
				},
			})
		);
		return { asBoard, boardId, personId };
	}

	it("a perk link and a venture link ending in punctuation get a ref with that exact url, and a flagged check shows in flagged()", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard, boardId, personId } = await seedOdd(backend);
		await asBoard.mutation(api.perks.createPerk, {
			partner: "Acme",
			title: "Deal 2",
			terms: "Terms apply.",
			category: "other",
			contactId: boardId,
			link: "https://example.net/c,",
		});
		const venture = "https://example.org/d)";
		await backend
			.withIdentity({ email: "mia@example.com" })
			.mutation(api.people.updateOwnProfile, {
				links: [{ label: "", url: venture }],
			});
		const { refs } = await rows(backend);
		const urls = refs.map((reference) => reference.url);
		expect(urls).toContain(ODD);
		expect(urls).toContain("https://example.net/c,");
		expect(
			refs.find((reference) => reference.sourceId === personId)?.url
		).toBe(venture);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "k");
		stubFetch({
			matches: [{ threatType: "MALWARE", threat: { url: ODD } }],
		});
		await backend.action(internal.linkSafety.check, { url: ODD });
		expect(
			await asBoard.query(api.linkSafety.flagged, { urls: [ODD] })
		).toEqual({ [ODD]: "MALWARE" });
	});

	it("the backfill seeds the venture verdict for such a url", async () => {
		const backend = convexTest(schema, modules);
		await seedOdd(backend);
		await backend.run(async (context) => {
			const verdicts = await context.db.query("linkVerdicts").collect();
			const references = await context.db.query("linkRefs").collect();
			for (const row of [...verdicts, ...references])
				await context.db.delete(row._id);
		});
		vi.stubEnv("SAFE_BROWSING_API_KEY", "");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		await runAndCollectLogs(backend, async () => {
			await backend.mutation(internal.backfillLinkReferences.run, {
				dryRun: false,
			});
		});
		warn.mockRestore();
		expect(
			await verdictOf(backend, "https://example.org/b)")
		).toMatchObject({ threat: "MALWARE", checkedAt: 7 });
	});
});

describe("linkSafety.check", () => {
	it("writes the threat and checkedAt for a match, sending the key in a header", async () => {
		const backend = convexTest(schema, modules);
		await pending(backend);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "secret-key");
		const fetchMock = stubFetch({
			matches: [{ threatType: "MALWARE", threat: { url: LINK_A } }],
		});
		await backend.action(internal.linkSafety.check, { url: LINK_A });
		const [endpoint, init] = fetchMock.mock.calls[0];
		expect(endpoint).toBe(ENDPOINT);
		expect(new Headers(init.headers).get("X-Goog-Api-Key")).toBe(
			"secret-key"
		);
		const body = JSON.parse(init.body as string) as {
			threatInfo: { threatEntries: { url: string }[] };
		};
		expect(body.threatInfo.threatEntries).toEqual([{ url: LINK_A }]);
		const row = await verdictOf(backend, LINK_A);
		expect(row?.threat).toBe("MALWARE");
		expect(row?.checkedAt).toBeTypeOf("number");
	});

	it("matches a trailing-slash verdict", async () => {
		const backend = convexTest(schema, modules);
		await pending(backend, "https://example.com");
		vi.stubEnv("SAFE_BROWSING_API_KEY", "k");
		stubFetch({
			matches: [
				{
					threatType: "MALWARE",
					threat: { url: "https://example.com/" },
				},
			],
		});
		await backend.action(internal.linkSafety.check, {
			url: "https://example.com",
		});
		expect(
			await verdictField(backend, "https://example.com", "threat")
		).toBe("MALWARE");
	});

	it("a clean answer writes only checkedAt", async () => {
		const backend = convexTest(schema, modules);
		await pending(backend);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "k");
		stubFetch({});
		await backend.action(internal.linkSafety.check, { url: LINK_A });
		const row = await verdictOf(backend, LINK_A);
		expect(row?.threat).toBeUndefined();
		expect(row?.checkedAt).toBeTypeOf("number");
	});

	it("writes nothing for a deleted row", async () => {
		const backend = convexTest(schema, modules);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "k");
		stubFetch({
			matches: [{ threatType: "MALWARE", threat: { url: LINK_A } }],
		});
		await backend.action(internal.linkSafety.check, { url: LINK_A });
		expect(await verdictOf(backend, LINK_A)).toBeNull();
	});

	it("leaves the row pending and schedules no retry without a key", async () => {
		const backend = convexTest(schema, modules);
		await pending(backend);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		await backend.action(internal.linkSafety.check, { url: LINK_A });
		warn.mockRestore();
		expect(
			await verdictField(backend, LINK_A, "checkedAt")
		).toBeUndefined();
		expect(await checkJobs(backend)).toHaveLength(0);
	});

	it("retries a 500 after 60 s with attempt 1, and stops after attempt 3", async () => {
		const backend = convexTest(schema, modules);
		await pending(backend);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "k");
		stubFetch("nope", 500);
		const err = vi.spyOn(console, "error").mockImplementation(() => {});
		const before = Date.now();
		await backend.action(internal.linkSafety.check, { url: LINK_A });
		const [job] = await checkJobs(backend);
		expect(job.args).toEqual([{ url: LINK_A, attempt: 1 }]);
		expect(job.scheduledTime - before).toBeGreaterThanOrEqual(60_000);
		expect(job.scheduledTime - before).toBeLessThan(65_000);
		await backend.action(internal.linkSafety.check, {
			url: LINK_A,
			attempt: 3,
		});
		err.mockRestore();
		expect(await checkJobs(backend)).toHaveLength(1);
		expect(
			await verdictField(backend, LINK_A, "checkedAt")
		).toBeUndefined();
	});

	it("a thrown fetch logs the error name only and writes nothing", async () => {
		const backend = convexTest(schema, modules);
		await pending(backend);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "secret-key");
		vi.stubGlobal(
			"fetch",
			vi.fn(() =>
				Promise.reject(new TypeError(`fetch failed for ${LINK_A}`))
			)
		);
		const err = vi.spyOn(console, "error").mockImplementation(() => {});
		await backend.action(internal.linkSafety.check, { url: LINK_A });
		const logged = err.mock.calls.flat().map(String).join(" ");
		err.mockRestore();
		expect(logged).toContain("TypeError");
		expect(logged).not.toContain("example.com");
		expect(logged).not.toContain("secret-key");
		expect(
			await verdictField(backend, LINK_A, "checkedAt")
		).toBeUndefined();
	});

	it("a url typed into an event is checked end to end by the scheduled job", async () => {
		const backend = convexTest(schema, modules);
		const { asBoard } = await seedBoard(backend);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "k");
		stubFetch({
			matches: [
				{ threatType: "SOCIAL_ENGINEERING", threat: { url: LINK_A } },
			],
		});
		await runAndCollectLogs(backend, async () => {
			const eventId = await makeEvent(asBoard);
			await asBoard.mutation(api.events.updateEvent, {
				eventId,
				link: LINK_A,
			});
		});
		expect(await verdictField(backend, LINK_A, "threat")).toBe(
			"SOCIAL_ENGINEERING"
		);
	});
});

describe("linkSafety.check when the verdict is gone", () => {
	it("neither fetches nor retries", async () => {
		const backend = convexTest(schema, modules);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "k");
		const fetchMock = stubFetch("nope", 500);
		await backend.action(internal.linkSafety.check, { url: LINK_A });
		expect(fetchMock).not.toHaveBeenCalled();
		expect(await checkJobs(backend)).toHaveLength(0);
	});

	it("does not retry when the row vanished during the request", async () => {
		const backend = convexTest(schema, modules);
		await pending(backend);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "k");
		const fetchMock = vi.fn(async () => {
			await backend.run(async (context) => {
				const row = await context.db.query("linkVerdicts").first();
				if (row) await context.db.delete(row._id);
			});
			return new Response("nope", { status: 500 });
		});
		vi.stubGlobal("fetch", fetchMock);
		const err = vi.spyOn(console, "error").mockImplementation(() => {});
		await backend.action(internal.linkSafety.check, { url: LINK_A });
		err.mockRestore();
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(await checkJobs(backend)).toHaveLength(0);
	});
});

describe("linkSafety.flagged", () => {
	it("returns only the flagged urls", async () => {
		const backend = convexTest(schema, modules);
		await seedVerdicts(backend);
		const out = await backend
			.withIdentity({ email: "boss@example.com" })
			.query(api.linkSafety.flagged, {
				urls: [LINK_A, LINK_B, "https://example.net/unknown"],
			});
		expect(out).toEqual({ [LINK_A]: "MALWARE" });
	});

	it("refuses a signed-out caller and more than 50 urls", async () => {
		const backend = convexTest(schema, modules);
		await seedVerdicts(backend);
		await expect(
			backend.query(api.linkSafety.flagged, { urls: [LINK_A] })
		).rejects.toThrow();
		const urls = Array.from(
			{ length: 51 },
			(_, index) => `https://example.com/${String(index)}`
		);
		await expect(
			backend
				.withIdentity({ email: "boss@example.com" })
				.query(api.linkSafety.flagged, { urls })
		).rejects.toThrow(/TooManyLinks/);
	});
});

describe("linkSafety.recheckStale", () => {
	it("checks pending and week-old rows in one call and leaves fresh rows alone", async () => {
		const backend = convexTest(schema, modules);
		const now = Date.now();
		const stale = "https://example.com/stale";
		const fresh = "https://example.com/fresh";
		await backend.run(async (context) => {
			await context.db.insert("linkVerdicts", { url: LINK_A });
			await context.db.insert("linkVerdicts", {
				url: stale,
				checkedAt: now - 8 * DAY,
			});
			await context.db.insert("linkVerdicts", {
				url: fresh,
				checkedAt: now - DAY,
			});
		});
		vi.stubEnv("SAFE_BROWSING_API_KEY", "k");
		const fetchMock = stubFetch({
			matches: [{ threatType: "MALWARE", threat: { url: stale } }],
		});
		await backend.action(internal.linkSafety.recheckStale, {});
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as {
			threatInfo: { threatEntries: { url: string }[] };
		};
		expect(
			body.threatInfo.threatEntries
				.map((entry) => entry.url)
				.toSorted(byText)
		).toEqual([LINK_A, stale]);
		expect(await verdictField(backend, stale, "threat")).toBe("MALWARE");
		expect(
			await verdictField(backend, LINK_A, "checkedAt")
		).toBeGreaterThanOrEqual(now);
		expect(await verdictField(backend, fresh, "checkedAt")).toBe(now - DAY);
	});
});

const BATCH = 500;

async function pendingRows(backend: Backend, count: number) {
	await backend.run(async (context) => {
		for (let index = 0; index < count; index++)
			await context.db.insert("linkVerdicts", {
				url: `https://example.com/${String(index)}`,
			});
	});
}

describe("linkSafety.recheckStale chaining", () => {
	it("chains itself on a full batch", async () => {
		const backend = convexTest(schema, modules);
		await pendingRows(backend, BATCH);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "k");
		stubFetch({});
		await backend.action(internal.linkSafety.recheckStale, {});
		expect(
			await jobsNamed(backend, "linkSafety:recheckStale")
		).toHaveLength(1);
	});

	it("stops on a short batch", async () => {
		const backend = convexTest(schema, modules);
		await pendingRows(backend, BATCH - 1);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "k");
		stubFetch({});
		await backend.action(internal.linkSafety.recheckStale, {});
		expect(
			await jobsNamed(backend, "linkSafety:recheckStale")
		).toHaveLength(0);
	});

	it("stops when the API fails, even on a full batch", async () => {
		const backend = convexTest(schema, modules);
		await pendingRows(backend, BATCH);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "k");
		stubFetch("nope", 500);
		const err = vi.spyOn(console, "error").mockImplementation(() => {});
		await backend.action(internal.linkSafety.recheckStale, {});
		err.mockRestore();
		expect(
			await jobsNamed(backend, "linkSafety:recheckStale")
		).toHaveLength(0);
	});
});

describe("backfillLinkReferences.run", () => {
	it("a dry run writes nothing, schedules nothing and reports where to go next", async () => {
		const backend = convexTest(schema, modules);
		await seedPeople(backend);
		const out = await backend.mutation(
			internal.backfillLinkReferences.run,
			{ dryRun: true }
		);
		expect(out).toMatchObject({
			table: "people",
			refs: 2,
			isDone: false,
			nextTable: "events",
			continueCursor: null,
		});
		expect(await rows(backend)).toEqual({ refs: [], verdicts: [] });
		expect(await jobsNamed(backend, "linkSafety:check")).toHaveLength(0);
	});

	it("a dry run can be walked table by table to the end", async () => {
		const backend = convexTest(schema, modules);
		await seedPeople(backend);
		const seen: string[] = [];
		let found = 0;
		let next: { table?: string; cursor: string | null } = { cursor: null };
		for (let step = 0; step < 20; step++) {
			const out = await backend.mutation(
				internal.backfillLinkReferences.run,
				{ dryRun: true, ...next }
			);
			seen.push(out.table);
			found += out.refs;
			if (out.isDone) break;
			const nextTable = out.nextTable ?? undefined;
			next = {
				...(nextTable !== undefined && { table: nextTable }),
				cursor: out.continueCursor,
			};
		}
		expect(seen).toEqual([...LINK_SOURCE_TABLES]);
		expect(found).toBe(3);
	});

	it("a real run creates refs and verdicts, copies a stored verdict, schedules no per-url check and one recheck at the end", async () => {
		const backend = convexTest(schema, modules);
		const { flagged } = await seedPeople(backend);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		await runAndCollectLogs(backend, async () => {
			await backend.mutation(internal.backfillLinkReferences.run, {
				dryRun: false,
			});
		});
		warn.mockRestore();
		const { refs } = await rows(backend);
		expect(
			refs
				.filter((reference) => reference.sourceId === flagged)
				.map((reference) => reference.url)
				.toSorted(byText)
		).toEqual([LINK_A, LINK_B]);
		expect(refs).toHaveLength(3);
		expect(await verdictOf(backend, LINK_A)).toMatchObject({
			threat: "MALWARE",
			checkedAt: 5,
		});
		const pendingVerdict = await verdictOf(backend, LINK_B);
		expect(pendingVerdict).not.toBeNull();
		expect(pendingVerdict?.checkedAt).toBeUndefined();
		expect(await jobsNamed(backend, "linkSafety:check")).toHaveLength(0);
		expect(
			await jobsNamed(backend, "linkSafety:recheckStale")
		).toHaveLength(1);
	});

	it("caps the refs of one document at MAX_URLS_PER_SOURCE", async () => {
		const backend = convexTest(schema, modules);
		const personId = await backend.run((context) =>
			context.db.insert("people", {
				email: "many@example.com",
				firstName: "Many",
				lastName: "",
				tier: "member",
				stage: "active",
				stageSince: 0,
				board: {
					noteLog: Array.from({ length: 8 }, (_, note) => ({
						text: Array.from(
							{ length: MAX_URLS_PER_TEXT },
							(_url, index) =>
								`https://example.com/n${String(note)}-${String(index)}`
						).join(" "),
						at: 0,
					})),
				},
			})
		);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		await runAndCollectLogs(backend, async () => {
			await backend.mutation(internal.backfillLinkReferences.run, {
				dryRun: false,
			});
		});
		warn.mockRestore();
		const { refs } = await rows(backend);
		expect(
			refs.filter((reference) => reference.sourceId === personId)
		).toHaveLength(MAX_URLS_PER_SOURCE);
	});

	it("gives a pending verdict the venture's stored result, and leaves a checked one alone", async () => {
		const backend = convexTest(schema, modules);
		await seedPeople(backend);
		await backend.run(async (context) => {
			await context.db.insert("linkVerdicts", { url: LINK_A });
		});
		vi.stubEnv("SAFE_BROWSING_API_KEY", "");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		await runAndCollectLogs(backend, async () => {
			await backend.mutation(internal.backfillLinkReferences.run, {
				dryRun: false,
			});
		});
		warn.mockRestore();
		expect(await verdictOf(backend, LINK_A)).toMatchObject({
			threat: "MALWARE",
			checkedAt: 5,
		});
		await backend.run(async (context) => {
			const row = await context.db
				.query("linkVerdicts")
				.withIndex("by_url", (range) => range.eq("url", LINK_A))
				.first();
			if (row)
				await context.db.patch(row._id, {
					threat: undefined,
					checkedAt: 9,
				});
		});
		await runAndCollectLogs(backend, async () => {
			await backend.mutation(internal.backfillLinkReferences.run, {
				dryRun: false,
			});
		});
		const kept = await verdictOf(backend, LINK_A);
		expect(kept?.checkedAt).toBe(9);
		expect(kept?.threat).toBeUndefined();
	});

	it("is idempotent: a dry run after a real run finds nothing", async () => {
		const backend = convexTest(schema, modules);
		await seedPeople(backend);
		vi.stubEnv("SAFE_BROWSING_API_KEY", "");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		await runAndCollectLogs(backend, async () => {
			await backend.mutation(internal.backfillLinkReferences.run, {
				dryRun: false,
			});
		});
		warn.mockRestore();
		const before = await rows(backend);
		const out = await backend.mutation(
			internal.backfillLinkReferences.run,
			{ dryRun: true }
		);
		expect(out.refs).toBe(0);
		expect(await rows(backend)).toEqual(before);
	});
});
