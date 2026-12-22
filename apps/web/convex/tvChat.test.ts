import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { OPINION_TV_MS } from "./lib/chat/constants.ts";
import { chatSlideIdOf, chatSlidePaths } from "./lib/tv/chatSlideSource.ts";
import {
	parseConfigXml,
	serializeConfig,
	type TvConfigSlide,
} from "./lib/tv/configXml.ts";
import { TV_LIMITS } from "./lib/tv/constants.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

// The real clock at load: an action reads the real clock, not the faked one,
// so the fixture starts there and only the mutations' clock moves.
const T0 = Date.now();
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const SYNC = "tvChat:syncChatSlide";
const RENDER = "tvChat:renderChatSlide";

const CITED = [
	{
		messageId: "m1",
		sentAt: T0 - 2000,
		senderName: "Ada Example",
		speaker: 0,
		text: "Tabs are better. Spaces are fine too.",
	},
	{
		messageId: "m2",
		sentAt: T0 - 1000,
		senderName: "Bo Example",
		speaker: 1,
		text: "Spaces win, see https://example.com/spaces",
	},
];

const MANUAL: TvConfigSlide = {
	id: "a",
	type: "image",
	src: "slides/a.png",
	duration: 15,
	enabled: true,
	title: "A",
};

type Backend = ReturnType<typeof makeBackend>;

function makeBackend() {
	return convexTest(schema, modules);
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
	vi.setSystemTime(T0);
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

let seeded = 0;

/** An approved opinion, decided at `decidedAt` (the clock's time when not given). */
async function seedOpinion(
	backend: Backend,
	fields: {
		status?: "pending" | "approved";
		decidedAt?: number;
		title?: string;
		/** Approved before slides existed. */
		isOldApproval?: boolean;
	} = {}
): Promise<Id<"chatSuggestions">> {
	seeded += 1;
	const status = fields.status ?? "approved";
	return backend.run((context) =>
		context.db.insert("chatSuggestions", {
			sourceKey: `opinion:seed-${seeded}`,
			kind: "opinion",
			status,
			payload: {
				kind: "opinion",
				opinion: { title: fields.title ?? "Tabs beat spaces" },
			},
			citedMessages: CITED,
			confidence: 0.7,
			firstSeenAt: T0,
			...(status === "approved"
				? { decidedAt: fields.decidedAt ?? T0 }
				: {}),
			...(status === "approved" && fields.isOldApproval !== true
				? { tvUntil: (fields.decidedAt ?? T0) + OPINION_TV_MS }
				: {}),
		})
	);
}

async function slidesOf(backend: Backend): Promise<TvConfigSlide[]> {
	const row = await backend.run((context) =>
		context.db.query("tvConfig").first()
	);
	const parsed = parseConfigXml(row?.xml ?? "");
	return parsed.isOk() ? parsed.value.slides : [];
}

async function chatSlides(backend: Backend): Promise<TvConfigSlide[]> {
	const slides = await slidesOf(backend);
	return slides.filter((slide) => slide.source === "chat");
}

async function chatSlideIds(backend: Backend): Promise<string[]> {
	const slides = await chatSlides(backend);
	return slides.map((slide) => slide.suggestion ?? "");
}

async function configVersion(backend: Backend): Promise<number | undefined> {
	const row = await backend.run((context) =>
		context.db.query("tvConfig").first()
	);
	return row?.version;
}

function chatFiles(backend: Backend, id: Id<"chatSuggestions">) {
	return backend.run((context) =>
		context.db
			.query("tvAssets")
			.withIndex("by_sourceSuggestion", (range) =>
				range.eq("sourceSuggestionId", id)
			)
			.collect()
	);
}

function pageOf(backend: Backend, id: Id<"chatSuggestions">): Promise<string> {
	return backend.run(async (context) => {
		const row = await context.db
			.query("tvAssets")
			.withIndex("by_path", (range) =>
				range.eq("path", chatSlidePaths(id).html)
			)
			.first();
		const blob =
			row === null ? null : await context.storage.get(row.fileId);
		return blob === null ? "" : blob.text();
	});
}

function pendingJobs(backend: Backend, name: string) {
	return backend.run(async (context) => {
		const jobs = await context.db.system
			.query("_scheduled_functions")
			.collect();
		return jobs.filter(
			(job) => job.name === name && job.state.kind === "pending"
		);
	});
}

/** Runs every pending sync the way the scheduler would, with its own args. */
async function runPendingSyncs(backend: Backend): Promise<void> {
	const jobs = await pendingJobs(backend, SYNC);
	for (const job of jobs)
		await backend.mutation(
			internal.tvChat.syncChatSlide,
			job.args[0] as { suggestionId: Id<"chatSuggestions"> }
		);
}

function render(backend: Backend, id: Id<"chatSuggestions">) {
	return backend.action(internal.tvChat.renderChatSlide, {
		suggestionId: id,
	});
}

describe("syncChatSlide", () => {
	it("schedules the render for an approved opinion, by name and args", async () => {
		const backend = makeBackend();
		const id = await seedOpinion(backend);
		await backend.mutation(internal.tvChat.syncChatSlide, {
			suggestionId: id,
		});
		const jobs = await pendingJobs(backend, RENDER);
		expect(jobs.map((job): unknown => job.args)).toEqual([
			[{ suggestionId: id }],
		]);
	});

	it("schedules no render for an opinion nobody approved", async () => {
		const backend = makeBackend();
		const id = await seedOpinion(backend, { status: "pending" });
		await backend.mutation(internal.tvChat.syncChatSlide, {
			suggestionId: id,
		});
		expect(await pendingJobs(backend, RENDER)).toEqual([]);
		expect(await chatSlides(backend)).toEqual([]);
	});

	it("does not add an opinion to a TV that is already full", async () => {
		const backend = makeBackend();
		const slides = Array.from(
			{ length: TV_LIMITS.maxSlides },
			(_, index) => ({
				...MANUAL,
				id: `slide-${index + 1}`,
				src: `slides/s${index + 1}.png`,
			})
		);
		await backend.run((context) =>
			context.db.insert("tvConfig", {
				transition: "fade",
				version: 1,
				xml: serializeConfig({ transition: "fade", slides }),
			})
		);
		const id = await seedOpinion(backend);
		await backend.mutation(internal.tvChat.syncChatSlide, {
			suggestionId: id,
		});
		expect(await pendingJobs(backend, RENDER)).toEqual([]);
		expect(await chatSlides(backend)).toEqual([]);
	});

	it("leaves the TV four weeks after the decision: a minute before it stays, a minute after it goes", async () => {
		const backend = makeBackend();
		const id = await seedOpinion(backend);
		await render(backend, id);
		expect(await chatSlideIds(backend)).toEqual([id]);

		vi.setSystemTime(T0 + OPINION_TV_MS - MINUTE_MS);
		await backend.mutation(internal.tvChat.reconcileChatSlides, {});
		await runPendingSyncs(backend);
		expect(await chatSlideIds(backend)).toEqual([id]);

		vi.setSystemTime(T0 + OPINION_TV_MS + MINUTE_MS);
		await backend.mutation(internal.tvChat.reconcileChatSlides, {});
		const scheduled = await pendingJobs(backend, SYNC);
		expect(scheduled.map((job): unknown => job.args)).toContainEqual([
			{ suggestionId: id },
		]);
		await runPendingSyncs(backend);
		expect(await chatSlides(backend)).toEqual([]);
		expect(await chatFiles(backend, id)).toEqual([]);
	});
});

describe("renderChatSlide", () => {
	it("lists the slide in config.xml with the opinion's title, and its page holds no sender name", async () => {
		const backend = makeBackend();
		const id = await seedOpinion(backend, { title: "Tabs beat spaces" });
		await render(backend, id);
		expect(await chatSlides(backend)).toMatchObject([
			{
				id: chatSlideIdOf(id),
				type: "html",
				src: chatSlidePaths(id).html,
				enabled: true,
				title: "Tabs beat spaces",
				source: "chat",
				suggestion: id,
			},
		]);
		const page = await pageOf(backend, id);
		expect(page).toContain("Tabs beat spaces");
		expect(page).toContain("Spaces win");
		expect(page).not.toContain("Ada Example");
		expect(page).not.toContain("Bo Example");
	});

	it("titles the slide on one line, with what slideText prints", async () => {
		const backend = makeBackend();
		const id = await seedOpinion(backend, {
			title: "Tabs\nbeat @ada.example spaces",
		});
		await render(backend, id);
		const [slide] = await chatSlides(backend);
		expect(slide.title).toBe("Tabs beat … spaces");
	});

	it("copies its two fonts under assets/chat/<id>/, as its own files", async () => {
		const backend = makeBackend();
		const id = await seedOpinion(backend);
		await render(backend, id);
		const rows = await chatFiles(backend, id);
		const paths = rows.map((row) => row.path);
		expect([...paths].sort()).toEqual(
			[
				chatSlidePaths(id).html,
				...Object.values(chatSlidePaths(id).fonts),
			].sort()
		);
	});

	it("changes the page when the invite link changes, so the reconcile re-renders it", async () => {
		const backend = makeBackend();
		const id = await seedOpinion(backend);
		vi.stubEnv("WHATSAPP_INVITE_URL", "https://chat.example.com/invite-a");
		await render(backend, id);
		const first = await pageOf(backend, id);
		expect(first).toContain("Join the chat");
		vi.stubEnv("WHATSAPP_INVITE_URL", "https://chat.example.com/invite-b");
		await render(backend, id);
		expect(await pageOf(backend, id)).not.toBe(first);
	});

	it("writes nothing for an opinion whose slide is current", async () => {
		const backend = makeBackend();
		const id = await seedOpinion(backend);
		await render(backend, id);
		const version = await configVersion(backend);
		const files = await chatFiles(backend, id);
		await render(backend, id);
		expect(await configVersion(backend)).toBe(version);
		expect(await chatFiles(backend, id)).toHaveLength(files.length);
	});
});

describe("reconcileChatSlides", () => {
	it("syncs the chat slides on the TV and the opinions decided in the last four weeks, and no others", async () => {
		const backend = makeBackend();
		const recent = await seedOpinion(backend, { decidedAt: T0 - DAY_MS });
		// Decided four weeks and two days ago: outside the window the reconcile reads.
		await seedOpinion(backend, {
			decidedAt: T0 - OPINION_TV_MS - 2 * DAY_MS,
		});
		await seedOpinion(backend, { status: "pending" });
		// On the TV since its decision (27 days ago); found by the config, not the window.
		const shown = await seedOpinion(backend, {
			decidedAt: T0 - OPINION_TV_MS + DAY_MS,
		});
		await render(backend, shown);
		vi.setSystemTime(T0 + 2 * DAY_MS);

		await backend.mutation(internal.tvChat.reconcileChatSlides, {});
		const jobs = await pendingJobs(backend, SYNC);
		const synced = jobs.map(
			(job) => (job.args[0] as { suggestionId: string }).suggestionId
		);
		expect([...new Set(synced)].sort()).toEqual([recent, shown].sort());
	});
});

describe("an opinion the board never saw as a slide", () => {
	it("stays off the TV when it was approved before slides existed", async () => {
		const backend = makeBackend();
		await seedOpinion(backend, { isOldApproval: true });
		await backend.mutation(internal.tvChat.reconcileChatSlides, {});
		await runPendingSyncs(backend);
		expect(await chatSlides(backend)).toEqual([]);
	});

	it("does not come back when its render commits after the delete", async () => {
		const backend = makeBackend();
		const id = await seedOpinion(backend);
		const plan = await backend.query(internal.tvChat.chatSlidePlan, {
			suggestionId: id,
		});
		if (plan.kind !== "on") throw new Error("expected a slide to render");
		await backend.run((context) => context.db.delete(id));
		const outcome = await backend.mutation(
			internal.tvChat.commitChatSlide,
			{ suggestionId: id, html: plan.html, files: [] }
		);
		expect(outcome).toBe("stale");
		expect(await chatSlides(backend)).toEqual([]);
	});
});

describe("the owned-slide rules for a chat opinion", () => {
	it("refuses a commit of a page that is no longer the opinion's, and writes nothing", async () => {
		const backend = makeBackend();
		const id = await seedOpinion(backend);
		await render(backend, id);
		const version = await configVersion(backend);
		const outcome = await backend.mutation(
			internal.tvChat.commitChatSlide,
			{ suggestionId: id, html: "<html>an older page</html>", files: [] }
		);
		expect(outcome).toBe("stale");
		expect(await configVersion(backend)).toBe(version);
	});

	it("drops a file the opinion stored earlier, and leaves another opinion's files alone", async () => {
		const backend = makeBackend();
		const first = await seedOpinion(backend);
		const second = await seedOpinion(backend, { title: "Spaces win" });
		await render(backend, first);
		await render(backend, second);
		const secondBefore = await chatFiles(backend, second);
		const font = chatSlidePaths(first).fonts.body;
		const stalePath = `${font.slice(0, font.lastIndexOf("/"))}/stale.woff2`;
		await backend.run(async (context) => {
			const fileId = await context.storage.store(new Blob(["old"]));
			await context.db.insert("tvAssets", {
				path: stalePath,
				fileId,
				size: 3,
				contentType: "font/woff2",
				sourceSuggestionId: first,
			});
		});
		await render(backend, first);
		const firstRows = await chatFiles(backend, first);
		expect(firstRows.map((row) => row.path)).not.toContain(stalePath);
		expect(await chatFiles(backend, second)).toHaveLength(
			secondBefore.length
		);
	});

	it("keeps the opinion off the TV while a manual file sits at its page path", async () => {
		const backend = makeBackend();
		const id = await seedOpinion(backend);
		await backend.run(async (context) => {
			const fileId = await context.storage.store(new Blob(["manual"]));
			await context.db.insert("tvAssets", {
				path: chatSlidePaths(id).html,
				fileId,
				size: 6,
				contentType: "text/html",
			});
		});
		await backend.mutation(internal.tvChat.syncChatSlide, {
			suggestionId: id,
		});
		expect(await pendingJobs(backend, RENDER)).toEqual([]);
		expect(await chatSlides(backend)).toEqual([]);
	});

	it("takes only its own slide off when an opinion leaves the TV", async () => {
		const backend = makeBackend();
		const first = await seedOpinion(backend);
		const second = await seedOpinion(backend, { title: "Spaces win" });
		await render(backend, first);
		await render(backend, second);
		await backend.run((context) =>
			context.db.patch(first, { status: "pending" })
		);
		await backend.mutation(internal.tvChat.syncChatSlide, {
			suggestionId: first,
		});
		expect(await chatSlideIds(backend)).toEqual([second]);
		expect(await chatFiles(backend, first)).toEqual([]);
		const secondRows = await chatFiles(backend, second);
		expect(secondRows.length).toBeGreaterThan(0);
	});
});
