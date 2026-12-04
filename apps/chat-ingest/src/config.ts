export type Config = {
	/** Empty only in discovery mode. */
	groupId: string;
	/** CHAT_DISCOVER=1: the listener logs the id of each group it hears from, and stores nothing. */
	isDiscovery: boolean;
	convexSiteUrl: string;
	ingestSecret: string;
	dbPath: string;
	authDir: string;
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

function required(environment: Environment, name: string): string {
	const value = optional(environment, name);
	if (!value)
		throw new Error(`Missing required environment variable ${name}`);
	return value;
}

export function loadConfig(environment: Environment): Config {
	const isDiscovery = environment.CHAT_DISCOVER === "1";
	return {
		isDiscovery,
		groupId: isDiscovery
			? (optional(environment, "CHAT_GROUP_ID") ?? "")
			: required(environment, "CHAT_GROUP_ID"),
		convexSiteUrl: required(environment, "CHAT_CONVEX_SITE_URL").replace(
			/\/$/,
			""
		),
		ingestSecret: required(environment, "CHAT_INGEST_SECRET"),
		senderSalt: required(environment, "CHAT_SENDER_SALT"),
		dbPath:
			optional(environment, "CHAT_DB_PATH") ??
			"/var/lib/chat-ingest/messages.db",
		authDir:
			optional(environment, "CHAT_AUTH_DIR") ??
			"/var/lib/chat-ingest/auth",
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
	};
}
