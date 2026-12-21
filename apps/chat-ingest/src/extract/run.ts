import { guarded, parseJson } from "@j-os/result";
import { ok, Result } from "neverthrow";

import {
	BATCH_MAX,
	CHAT_PATHS,
	EVENT_KINDS,
	type ChatHeartbeat,
	type ChatSuggestion,
} from "../contract.ts";
import { unexpected, type UnexpectedError } from "../errors.ts";
import { describeModelError, type ModelError } from "../models/errors.ts";
import { withinCaps } from "../pipeline/caps.ts";
import { extractCongrats } from "../pipeline/congrats.ts";
import { extractEvents, type KnownEvent } from "../pipeline/events.ts";
import { withMentionNames } from "../pipeline/mentions.ts";
import { extractOpinions } from "../pipeline/opinions.ts";
import {
	MS_PER_DAY,
	type Chat,
	type Sidecar,
	type SystemOne,
} from "../pipeline/shared.ts";
import { buildThreads } from "../pipeline/threads.ts";
import { describePostError, type PostError } from "../post.ts";
import {
	META_KEYS,
	RETENTION_MS,
	storeError,
	type MessageStore,
	type StoredMessage,
	type StoreError,
} from "../store.ts";

const OPINION_WINDOW_DAYS = 3;
const OPINION_WINDOW_MS = OPINION_WINDOW_DAYS * MS_PER_DAY;
/** The models need about 40 minutes for this many, and the unit stops a run after two hours. */
const BATCH_LIMIT = 300;
/** A reconnect within this long does not count as a lost connection. */
const DISCONNECTED_GRACE_MS = 3_600_000;
/** Keeps each POST body well under the Convex HTTP request size limit. */
const BODY_MAX_CHARS = 1_500_000;
const EMPTY_BODY_CHARS = JSON.stringify({ suggestions: [] }).length;

type Counts = ChatHeartbeat["counts"];
type Deps = {
	store: MessageStore;
	systemOne: SystemOne;
	chat: Chat;
	sidecar: Sidecar;
	post: (path: string, body: unknown) => Promise<Result<void, PostError>>;
	log: (message: string) => void;
	/** The name of a person the chat mentions by number, when it is known. */
	nameOfMention: (digits: string) => string | null;
	now: number;
};

/** Why a night's run failed: a POST that did not go through, or a database write that did not. */
type RunError = PostError | StoreError | UnexpectedError;

export function describeRunError(error: RunError): string {
	return error.kind === "write-failed" || error.kind === "unexpected"
		? error.message
		: describePostError(error);
}

const EVENT_KIND_SET = new Set<unknown>(EVENT_KINDS);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isEventPayload(payload: unknown): boolean {
	return (
		isRecord(payload) &&
		typeof payload.name === "string" &&
		typeof payload.eventKind === "string" &&
		EVENT_KIND_SET.has(payload.eventKind) &&
		typeof payload.dateAgreed === "boolean" &&
		typeof payload.timeGuessed === "boolean" &&
		typeof payload.atJfloorScore === "number"
	);
}

function isKnownEvent(value: unknown): value is KnownEvent {
	return (
		isRecord(value) &&
		EVENT_KIND_SET.has(value.baseKind) &&
		typeof value.sourceKey === "string" &&
		typeof value.postedAt === "number" &&
		typeof value.confidence === "number" &&
		Array.isArray(value.citedMessageIds) &&
		value.citedMessageIds.every((id) => typeof id === "string") &&
		isEventPayload(value.payload)
	);
}

/** The events posted in the last 30 days; an entry that does not fit the shape is dropped. */
function readKnown(store: MessageStore): KnownEvent[] {
	return parseJson(store.getMeta(META_KEYS.knownEvents) ?? "[]")
		.map((parsed) =>
			Array.isArray(parsed)
				? parsed.filter((event) => isKnownEvent(event))
				: []
		)
		.unwrapOr([]);
}

function saveKnown(
	store: MessageStore,
	fresh: KnownEvent[],
	now: number
): void {
	const replaced = new Set(fresh.map((event) => event.sourceKey));
	const kept = readKnown(store).filter(
		(event) =>
			!replaced.has(event.sourceKey) &&
			event.postedAt >= now - RETENTION_MS
	);
	store.setMeta(META_KEYS.knownEvents, JSON.stringify([...kept, ...fresh]));
}

/**
 * Threads whose newest message is new tonight: older threads were posted before.
 * They are built from three days before the oldest new message, so a backlog
 * (history, or nights that failed) is read whole.
 */
function opinionMessages(
	store: MessageStore,
	pending: Set<string>,
	oldestPendingAt: number
): StoredMessage[] {
	return buildThreads(store.since(oldestPendingAt - OPINION_WINDOW_MS))
		.filter((thread) => {
			const last = thread.at(-1);
			return last !== undefined && pending.has(last.id);
		})
		.flat();
}

function countOf(suggestions: ChatSuggestion[], kind: string): number {
	return suggestions.filter((suggestion) => suggestion.kind === kind).length;
}

/** Runs one stage; a failure is logged by name and the stage's suggestions are empty. */
async function stage(
	name: string,
	log: Deps["log"],
	run: () => Promise<Result<ChatSuggestion[], ModelError>>
): Promise<{ suggestions: ChatSuggestion[]; failed: boolean }> {
	const result = await guarded(run, unexpected);
	if (result.isErr()) {
		log(`${name} stage failed: ${describeModelError(result.error)}`);
		return { suggestions: [], failed: true };
	}
	return { suggestions: result.value, failed: false };
}

/**
 * Splits the suggestions into POST bodies of at most `BATCH_MAX` items and
 * `BODY_MAX_CHARS` characters of JSON. A suggestion too big for a body on its
 * own is left out and counted; the caps make that unexpected.
 */
export function chunkBySize(suggestions: ChatSuggestion[]): {
	chunks: ChatSuggestion[][];
	tooBig: number;
} {
	const chunks: ChatSuggestion[][] = [];
	let chunk: ChatSuggestion[] = [];
	let chars = EMPTY_BODY_CHARS;
	let tooBig = 0;
	for (const suggestion of suggestions) {
		const size = JSON.stringify(suggestion).length + 1;
		if (EMPTY_BODY_CHARS + size > BODY_MAX_CHARS) {
			tooBig += 1;
			continue;
		}
		if (chunk.length === BATCH_MAX || chars + size > BODY_MAX_CHARS) {
			chunks.push(chunk);
			chunk = [];
			chars = EMPTY_BODY_CHARS;
		}
		chunk.push(suggestion);
		chars += size;
	}
	if (chunk.length > 0) chunks.push(chunk);
	return { chunks, tooBig };
}

async function postInChunks(
	post: Deps["post"],
	chunks: ChatSuggestion[][]
): Promise<Result<void, PostError>> {
	for (const chunk of chunks) {
		const posted = await post(CHAT_PATHS.suggestions, {
			suggestions: chunk,
		});
		if (posted.isErr()) return posted;
	}
	return ok();
}

/** Posts the chunks, then marks the messages processed when every stage ran. */
async function sendBatch(
	deps: Deps,
	chunks: ChatSuggestion[][],
	messages: StoredMessage[],
	hasFailedStage: boolean
): Promise<Result<void, RunError>> {
	const posted = await postInChunks(deps.post, chunks);
	return posted.isErr() || hasFailedStage
		? posted
		: deps.store.markProcessed(messages.map((message) => message.id));
}

/** Connected while the socket is open, and through a drop shorter than the grace period. */
function isConnected(store: MessageStore, now: number): boolean {
	if (store.getMeta(META_KEYS.connected) === "1") return true;
	const since = Number(
		store.getMeta(META_KEYS.disconnectedSince) ?? Number.NaN
	);
	return Number.isFinite(since) && now - since < DISCONNECTED_GRACE_MS;
}

function heartbeatOf(
	store: MessageStore,
	now: number,
	counts: Counts
): ChatHeartbeat {
	const lastMessageAt = Number(
		store.getMeta(META_KEYS.lastMessageAt) ?? Number.NaN
	);
	return {
		connected: isConnected(store, now),
		loggedOut: store.getMeta(META_KEYS.loggedOut) === "1",
		...(Number.isFinite(lastMessageAt) ? { lastMessageAt } : {}),
		lastRunAt: now,
		counts,
	};
}

/** Saves the known events that went out and purges old messages, whatever the POST did. */
function saveAndPurge(
	store: MessageStore,
	knownEvents: KnownEvent[],
	suggestions: ChatSuggestion[],
	now: number
): Result<void, StoreError> {
	const posted = new Set(
		suggestions.map((suggestion) => suggestion.sourceKey)
	);
	return Result.fromThrowable(() => {
		saveKnown(
			store,
			knownEvents.filter((event) => posted.has(event.sourceKey)),
			now
		);
		store.purgeOlderThan(now - RETENTION_MS);
	}, storeError)();
}

/**
 * Extracts events, congrats and opinions from the unprocessed messages and
 * posts them, cut to the Convex caps. Messages are marked processed only after
 * the POST succeeded and only when every stage ran; a stage that throws leaves
 * them for tomorrow. The known events that went out are saved and old messages purged
 * whatever the POST did. The heartbeat is posted even when the batch fails;
 * the batch's error is returned before the heartbeat's.
 */
export async function runNight(deps: Deps): Promise<Result<Counts, RunError>> {
	const { store, now } = deps;
	const messages = store.unprocessed(BATCH_LIMIT);
	const pending = new Set(messages.map((message) => message.id));
	let knownEvents: KnownEvent[] = [];
	const events = await stage("events", deps.log, async () => {
		const found = await extractEvents(messages, {
			systemOne: deps.systemOne,
			chat: deps.chat,
			sidecar: deps.sidecar,
			known: readKnown(store),
			lookup: (ids) => store.byIds(ids),
			now,
		});
		return found.map((extracted) => {
			knownEvents = extracted.known;
			return extracted.suggestions;
		});
	});
	const congrats = await stage("congrats", deps.log, () =>
		extractCongrats(messages, deps)
	);
	const opinions = await stage("opinions", deps.log, async () => {
		const found = await extractOpinions(
			opinionMessages(store, pending, messages[0]?.sentAt ?? now),
			deps
		);
		return found.map((suggestions) =>
			suggestions.filter((suggestion) => {
				const last = suggestion.citedMessages.at(-1);
				return last !== undefined && pending.has(last.messageId);
			})
		);
	});
	const { chunks, tooBig } = chunkBySize(
		withinCaps(
			withMentionNames(
				[
					...events.suggestions,
					...congrats.suggestions,
					...opinions.suggestions,
				],
				deps.nameOfMention
			)
		)
	);
	if (tooBig > 0)
		deps.log(`${tooBig} suggestions over the body size cap were left out`);
	const suggestions = chunks.flat();
	const counts: Counts = {
		event: countOf(suggestions, "event"),
		congrats: countOf(suggestions, "congrats"),
		opinion: countOf(suggestions, "opinion"),
	};
	const batch = await guarded(
		() =>
			sendBatch(
				deps,
				chunks,
				messages,
				events.failed || congrats.failed || opinions.failed
			),
		unexpected
	);
	const cleanup = saveAndPurge(store, knownEvents, suggestions, now);
	const outcome: Result<void, RunError> = cleanup.isErr() ? cleanup : batch;
	const sent = outcome.isErr()
		? { event: 0, congrats: 0, opinion: 0 }
		: counts;
	const heartbeat = await guarded(
		() => deps.post(CHAT_PATHS.heartbeat, heartbeatOf(store, now, sent)),
		unexpected
	);
	if (heartbeat.isErr())
		deps.log(`heartbeat failed: ${describeRunError(heartbeat.error)}`);
	const final: Result<void, RunError> =
		outcome.isOk() && heartbeat.isErr() ? heartbeat : outcome;
	return final.map(() => counts);
}
