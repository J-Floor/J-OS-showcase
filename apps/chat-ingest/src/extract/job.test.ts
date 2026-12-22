import { ok } from "neverthrow";
import { describe, expect, it, vi } from "vitest";

import { MessageStore } from "../store.ts";

import { extractJob } from "./job.ts";
import type { runNight } from "./night.ts";

const environment = {
	CHAT_GROUP_ID: "group-test@example.com",
	CHAT_CONVEX_SITE_URL: "https://example.com",
	CHAT_INGEST_SECRET: "secret-value",
	CHAT_SENDER_SALT: "salt-value",
	CHAT_DB_PATH: ":memory:",
};

describe("extractJob", () => {
	it("fails with the missing variable's name and runs nothing", async () => {
		const night = vi.fn<typeof runNight>();
		const rest: Record<string, string | undefined> = {
			...environment,
			CHAT_INGEST_SECRET: undefined,
		};
		const result = await extractJob(rest, night);
		expect(result._unsafeUnwrapErr()).toBe(
			"Missing required environment variable CHAT_INGEST_SECRET"
		);
		expect(night).not.toHaveBeenCalled();
	});

	it("closes the store after a successful run", async () => {
		const close = vi.spyOn(MessageStore.prototype, "close");
		const night = (() =>
			Promise.resolve(
				ok({ event: 1, congrats: 0, opinion: 2 })
			)) as unknown as typeof runNight;
		const result = await extractJob(environment, night);
		expect(result._unsafeUnwrap()).toBe(
			"Posted 1 events, 0 congrats, 2 opinions"
		);
		expect(close).toHaveBeenCalledOnce();
		close.mockRestore();
	});

	it("fails through the same path when the database cannot be opened", async () => {
		const night = vi.fn<typeof runNight>();
		const result = await extractJob(
			{ ...environment, CHAT_DB_PATH: "/nonexistent-dir/x.db" },
			night
		);
		expect(result.isErr()).toBe(true);
		expect(night).not.toHaveBeenCalled();
	});

	it("turns a throw inside the run into the failure message", async () => {
		const close = vi.spyOn(MessageStore.prototype, "close");
		const night = (() =>
			Promise.reject(
				new Error("database is locked")
			)) as unknown as typeof runNight;
		const result = await extractJob(environment, night);
		expect(result._unsafeUnwrapErr()).toBe("database is locked");
		expect(close).toHaveBeenCalledOnce();
		close.mockRestore();
	});
});
