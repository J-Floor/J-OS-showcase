import { describe, expect, it } from "vitest";

import { describeConfigError, loadConfig } from "./config.ts";

const full = {
	CHAT_GROUP_ID: "group-test@example.com",
	CHAT_CONVEX_SITE_URL: "https://example.com",
	CHAT_INGEST_SECRET: "secret-value",
	CHAT_SENDER_SALT: "salt-value",
	CHAT_DB_PATH: "/srv/chat/db",
	CHAT_AUTH_DB_PATH: "/srv/chat/auth.db",
	CHAT_OLLAMA_URL: "http://127.0.0.1:1",
	CHAT_DECISION_MODEL: "decision",
	CHAT_EXTRACT_MODEL: "extract",
	CHAT_SIDECAR: "uv run --project sidecar python sidecar/extract.py",
};

describe("loadConfig", () => {
	it("returns the typed config and splits the sidecar command", () => {
		expect(loadConfig(full)._unsafeUnwrap()).toEqual({
			isDiscovery: false,
			groupId: "group-test@example.com",
			convexSiteUrl: "https://example.com",
			ingestSecret: "secret-value",
			dbPath: "/srv/chat/db",
			picturesDir: "/srv/chat/pictures",
			authDbPath: "/srv/chat/auth.db",
			senderSalt: "salt-value",
			ollamaUrl: "http://127.0.0.1:1",
			decisionModel: "decision",
			chatModel: "extract",
			sidecarCommand: [
				"uv",
				"run",
				"--project",
				"sidecar",
				"python",
				"sidecar/extract.py",
			],
		});
	});

	it("applies the defaults", () => {
		const config = loadConfig({
			CHAT_GROUP_ID: "group-test@example.com",
			CHAT_CONVEX_SITE_URL: "https://example.com",
			CHAT_INGEST_SECRET: "secret-value",
			CHAT_SENDER_SALT: "salt-value",
		})._unsafeUnwrap();
		expect(config).toMatchObject({
			dbPath: "/var/lib/chat-ingest/messages.db",
			authDbPath: "/var/lib/chat-ingest/auth.db",
			ollamaUrl: "http://127.0.0.1:11434",
			decisionModel: "d1-2b-text",
			chatModel: "lfm3:1.7b-q4_K_M",
		});
		expect(config.sidecarCommand.slice(0, 2)).toEqual(["uv", "run"]);
	});

	it("names a missing variable without leaking other values", () => {
		const rest: Record<string, string | undefined> = { ...full };
		delete rest.CHAT_INGEST_SECRET;
		const message = describeConfigError(
			loadConfig(rest)._unsafeUnwrapErr()
		);
		expect(message).toContain("CHAT_INGEST_SECRET");
		expect(message).not.toContain("salt-value");
		expect(message).not.toContain("group-test");
	});

	it("needs no group id in discovery mode, and still needs it otherwise", () => {
		const rest: Record<string, string | undefined> = { ...full };
		delete rest.CHAT_GROUP_ID;
		expect(loadConfig(rest)._unsafeUnwrapErr()).toEqual({
			kind: "missing",
			name: "CHAT_GROUP_ID",
		});
		expect(
			loadConfig({ ...rest, CHAT_DISCOVER: "0" })._unsafeUnwrapErr()
		).toEqual({ kind: "missing", name: "CHAT_GROUP_ID" });
		expect(
			loadConfig({ ...rest, CHAT_DISCOVER: "1" })._unsafeUnwrap()
		).toMatchObject({
			isDiscovery: true,
			groupId: "",
		});
	});

	it("treats an empty variable as unset", () => {
		expect(
			loadConfig({ ...full, CHAT_INGEST_SECRET: "" })._unsafeUnwrapErr()
		).toEqual({ kind: "missing", name: "CHAT_INGEST_SECRET" });
		expect(
			loadConfig({
				...full,
				CHAT_DB_PATH: "",
				CHAT_SIDECAR: "",
			})._unsafeUnwrap()
		).toMatchObject({
			dbPath: "/var/lib/chat-ingest/messages.db",
			sidecarCommand: expect.arrayContaining(["uv"]) as string[],
		});
	});

	it("drops a trailing slash from the Convex site URL", () => {
		expect(
			loadConfig({
				...full,
				CHAT_CONVEX_SITE_URL: "https://example.com/",
			})._unsafeUnwrap().convexSiteUrl
		).toBe("https://example.com");
	});
});
