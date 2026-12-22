import { dirname, join } from "node:path";

import { err, ok, Result } from "neverthrow";

export type Config = {
	/** Empty only in discovery mode. */
	groupId: string;
	/** CHAT_DISCOVER=1: the listener lists the groups the phone is in, and stores nothing. */
	isDiscovery: boolean;
	convexSiteUrl: string;
	ingestSecret: string;
	dbPath: string;
	/** The kept pictures, beside the database. */
	picturesDir: string;
	authDbPath: string;
	senderSalt: string;
	ollamaUrl: string;
	decisionModel: string;
	chatModel: string;
	sidecarCommand: string[];
};

type Environment = Record<string, string | undefined>;

/** An empty variable counts as unset, so `CHAT_DB_PATH=` in a unit file falls back to the default. */
function optional(environment: Environment, name: string): string | undefined {
	const value = environment[name];
	return value === "" ? undefined : value;
}

/** A required variable that is unset or empty. */
type ConfigError = { kind: "missing"; name: string };

export function describeConfigError(error: ConfigError): string {
	return `Missing required environment variable ${error.name}`;
}

function required(
	environment: Environment,
	name: string
): Result<string, ConfigError> {
	const value = optional(environment, name);
	return value ? ok(value) : err({ kind: "missing", name });
}

export function loadConfig(
	environment: Environment
): Result<Config, ConfigError> {
	const isDiscovery = environment.CHAT_DISCOVER === "1";
	const groupId = isDiscovery
		? ok(optional(environment, "CHAT_GROUP_ID") ?? "")
		: required(environment, "CHAT_GROUP_ID");
	const databasePath =
		optional(environment, "CHAT_DB_PATH") ??
		"/var/lib/chat-ingest/messages.db";
	return Result.combine([
		groupId,
		required(environment, "CHAT_CONVEX_SITE_URL"),
		required(environment, "CHAT_INGEST_SECRET"),
		required(environment, "CHAT_SENDER_SALT"),
	]).map(([group, convexSiteUrl, ingestSecret, senderSalt]) => ({
		isDiscovery,
		groupId: group,
		convexSiteUrl: convexSiteUrl.replace(/\/$/, ""),
		ingestSecret,
		senderSalt,
		dbPath: databasePath,
		picturesDir: join(dirname(databasePath), "pictures"),
		authDbPath:
			optional(environment, "CHAT_AUTH_DB_PATH") ??
			"/var/lib/chat-ingest/auth.db",
		ollamaUrl:
			optional(environment, "CHAT_OLLAMA_URL") ??
			"http://127.0.0.1:11434",
		decisionModel:
			optional(environment, "CHAT_DECISION_MODEL") ?? "d1-2b-text",
		chatModel:
			optional(environment, "CHAT_EXTRACT_MODEL") ?? "lfm3:1.7b-q4_K_M",
		sidecarCommand:
			// The uv form is for local development only; the server sets CHAT_SIDECAR to its own venv's python.
			(
				optional(environment, "CHAT_SIDECAR") ??
				"uv run --project sidecar python sidecar/extract.py"
			).split(" "),
	}));
}
