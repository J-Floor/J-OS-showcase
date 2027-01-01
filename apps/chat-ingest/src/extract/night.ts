import { guarded } from "@j-os/result";
import { ok, Result } from "neverthrow";

import { chunkBySize } from "../app.ts";
import type { StoredMessage } from "../chat.ts";
import { type ChatHeartbeat, type ChatSuggestion } from "../contract.ts";
import { unexpected, type UnexpectedError } from "../errors.ts";
import type { Found } from "../found.ts";
import { log } from "../log.ts";
import type { Parts } from "../parts.ts";
import { withinCaps } from "../pipeline/caps.ts";
import { withMentionNames } from "../pipeline/mentions.ts";
import { describePostError, type PostError } from "../post.ts";
import { storeError, type StoreError } from "../store.ts";

import { congratsIn } from "./congrats.ts";
import { eventsIn } from "./events.ts";
import { syncFeedback } from "./feedback.ts";
import { keepKnownEvents } from "./known.ts";
import { opinionsIn } from "./opinions.ts";
import { coverOf, pictureInChat } from "./pictures.ts";
import type { Stage } from "./stage.ts";

/** The models need about 40 minutes for this many, and the unit stops a run after two hours. */
const BATCH_LIMIT = 300;

type Counts = ChatHeartbeat["counts"];

/** Why a night's run failed: a POST that did not go through, or a database write that did not. */
type RunError = PostError | StoreError | UnexpectedError;

export function describeRunError(error: RunError): string {
	return error.kind === "write-failed" || error.kind === "unexpected"
		? error.message
		: describePostError(error);
}

const NOTHING: Counts = { event: 0, congrats: 0, opinion: 0 };

/** What a night found and can post: the finds that fit the caps, and their suggestions cut into POST bodies. */
type Post = { found: Found[]; chunks: ChatSuggestion[][] };

/**
 * One night. A stage that fails is logged and the others still post; the
 * messages are marked read only when every stage ran and the app took them.
 * Known events are kept, old messages forgotten and the heartbeat sent
 * whatever happened before.
 */
export async function runNight(
	parts: Parts,
	now: number
): Promise<Result<Counts, RunError>> {
	const messages = parts.chat.unread(BATCH_LIMIT);
	const feedback = await syncFeedback(parts);
	const events = await eventsIn(messages, parts, now, feedback);
	const congrats = await congratsIn(messages, parts, feedback);
	const opinions = await opinionsIn(messages, parts, now, feedback);

	const post = postOf([events, congrats, opinions], parts);
	const isEveryStageDone = [events, congrats, opinions].every(
		(stage) => stage.complete
	);
	const suggested = await guarded(
		() => suggest(post, parts, isEveryStageDone ? messages : []),
		unexpected
	);
	if (suggested.isOk()) await sendPicturesOf(post, parts);
	const remembered = rememberAndForget(post, parts, now);
	const outcome = remembered.isErr() ? remembered : suggested;

	const counts = outcome.isOk() ? countsOf(post) : NOTHING;
	const hasFinished = isEveryStageDone && outcome.isOk();
	const reported = await report(
		{ counts, outcome: hasFinished ? "done" : "failed" },
		parts,
		now
	);
	return outcome.andThen(() => reported).map(() => counts);
}

/** The finds that fit the app's caps, with names for the people they mention. */
function postOf(stages: Stage[], parts: Parts): Post {
	const found = stages.flatMap((stage) => stage.found);
	const named = withMentionNames(
		found.map((item) => item.suggestion),
		parts.chat.nameOfMention
	);
	const { chunks, tooBig } = chunkBySize(withinCaps(named));
	if (tooBig > 0)
		log(`${tooBig} suggestions over the body size cap were left out`);
	const keys = new Set(chunks.flat().map((item) => item.sourceKey));
	return {
		found: found.filter((item) => keys.has(item.suggestion.sourceKey)),
		chunks,
	};
}

/** Suggests them to the app, then marks the messages that were read. */
async function suggest(
	post: Post,
	parts: Parts,
	read: StoredMessage[]
): Promise<Result<void, RunError>> {
	const posted = await parts.app.suggest(post.chunks);
	return posted.isErr()
		? posted
		: parts.chat.markRead(read.map((message) => message.id));
}

/** One event's picture: the one posted in the chat, else the cover of its page. No picture means nothing to send. */
async function sendPictureOf(
	found: Found,
	parts: Parts
): Promise<Result<void, PostError>> {
	const picture =
		(await pictureInChat(found, parts.chat)) ?? (await coverOf(found));
	if (picture === null) return ok();
	return parts.app.picture(found.suggestion.sourceKey, picture);
}

/** Each event's picture. One that cannot be read or sent is counted as failed; the others still go. */
async function sendPicturesOf(post: Post, parts: Parts): Promise<void> {
	let failed = 0;
	for (const event of post.found) {
		if (event.suggestion.kind !== "event") continue;
		const sent = await guarded(
			() => sendPictureOf(event, parts),
			unexpected
		);
		if (sent.isErr()) failed += 1;
	}
	if (failed > 0) log(`${failed} pictures could not be posted`);
}

/** Remembers the events that went out, so later messages can match them, and forgets old messages and their pictures. */
function rememberAndForget(
	post: Post,
	parts: Parts,
	now: number
): Result<void, StoreError> {
	const known = post.found.flatMap((item) => item.known ?? []);
	return Result.fromThrowable(() => {
		keepKnownEvents(parts.chat, known, now);
	}, storeError)().andThen(() => parts.chat.forget(now));
}

function countsOf(post: Post): Counts {
	function countOf(kind: ChatSuggestion["kind"]): number {
		return post.found.filter((item) => item.suggestion.kind === kind)
			.length;
	}
	return {
		event: countOf("event"),
		congrats: countOf("congrats"),
		opinion: countOf("opinion"),
	};
}

/** The heartbeat: how the chat is doing, what went out tonight, and whether the night finished. */
async function report(
	night: Pick<ChatHeartbeat, "counts" | "outcome">,
	parts: Parts,
	now: number
): Promise<Result<void, RunError>> {
	const reported = await guarded(
		() =>
			parts.app.heartbeat({
				...parts.chat.connection(now),
				lastRunAt: now,
				...night,
			}),
		unexpected
	);
	if (reported.isErr())
		log(`heartbeat failed: ${describeRunError(reported.error)}`);
	return reported;
}
