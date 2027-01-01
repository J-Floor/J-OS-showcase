import { ok, type Result } from "neverthrow";

import type { Picture } from "./chat.ts";
import type { Config } from "./config.ts";
import {
	BATCH_MAX,
	CHAT_PATHS,
	type ChatHeartbeat,
	type ChatSuggestion,
	type FeedbackResponse,
} from "./contract.ts";
import type { PostError } from "./post.ts";
import { fetchFeedback, postJson, postPicture } from "./post.ts";

/** Suggestions per POST body, and the body's size: the Convex HTTP request limit is well above both. */
const BODY_MAX_CHARS = 1_500_000;
const EMPTY_BODY_CHARS = JSON.stringify({ suggestions: [] }).length;

/** The app that the board reads: where suggestions, pictures and the heartbeat are posted. */
type App = {
	/** Posts the chunks in order; the first failed POST stops the rest. */
	suggest: (chunks: ChatSuggestion[][]) => Promise<Result<void, PostError>>;
	picture: (
		sourceKey: string,
		picture: Picture
	) => Promise<Result<void, PostError>>;
	heartbeat: (beat: ChatHeartbeat) => Promise<Result<void, PostError>>;
	feedback?: (since: number) => Promise<Result<FeedbackResponse, PostError>>;
};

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

/** The app at the address in the configuration, posted to with the bearer secret. */
export function postingApp(config: Config): App {
	function url(path: string): string {
		return `${config.convexSiteUrl}${path}`;
	}
	return {
		suggest: async (chunks) => {
			for (const chunk of chunks) {
				const posted = await postJson(
					url(CHAT_PATHS.suggestions),
					config.ingestSecret,
					{ suggestions: chunk }
				);
				if (posted.isErr()) return posted;
			}
			return ok();
		},
		picture: (sourceKey, picture) =>
			postPicture(url(CHAT_PATHS.picture), config.ingestSecret, {
				...picture,
				sourceKey,
			}),
		heartbeat: (beat) =>
			postJson(url(CHAT_PATHS.heartbeat), config.ingestSecret, beat),
		feedback: (since) =>
			fetchFeedback(
				`${url(CHAT_PATHS.feedback)}?since=${since}`,
				config.ingestSecret
			),
	};
}
