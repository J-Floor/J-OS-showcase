import { err, ok, type Result } from "neverthrow";

import type { ChatSuggestion, EventPayload } from "../contract.ts";
import type { ModelError } from "../models/errors.ts";
import type { DateRequest } from "../models/sidecar.ts";
import type { Answer, Question } from "../models/systemOne.ts";
import type { StoredMessage } from "../store.ts";

import { chooseDate, fillTimes, normaliseTime } from "./dates.ts";
import {
	mergePayload,
	mergedCitations,
	nextBaseKind,
	type EventDraft,
} from "./mergeEvent.ts";
import {
	citedMessage,
	firstCodePoints,
	messageState,
	MS_PER_DAY,
	stringField,
	textWithPreview,
	zurichDateTime,
	type Chat,
	type Sidecar,
	type SystemOne,
} from "./shared.ts";
import { snapFirst } from "./snap.ts";
import { sourceKey } from "./sourceKey.ts";

/** An event suggestion the bot posted: enough to match a later message and to rebuild the merged upsert. */
export type KnownEvent = {
	sourceKey: string;
	postedAt: number;
	confidence: number;
	payload: EventPayload;
	/** The event's kind apart from its follow-ups: see `nextBaseKind`. */
	baseKind: EventPayload["eventKind"];
	citedMessageIds: string[];
};

const DETECT: Record<string, Question> = {
	gathering: {
		type: "noul",
		instructions:
			"Does this message invite people to an event with a time or a sign-up link, or change or cancel one?",
		criteria: {
			false: "A question, a reply, small talk, a job post or a product",
			true: "An invitation to a talk, meetup, party, workshop, hackathon or demo night, or a change to one",
		},
	},
	at_jfloor: {
		type: "noul",
		instructions: "Does the gathering take place at J floor?",
	},
	kind: {
		type: "choice",
		instructions: "What does the message do?",
		criteria: {
			new: "Announces a new gathering",
			change: "Changes the time, place or details of an announced gathering",
			cancel: "Cancels an announced gathering",
			noise: "None of these",
		},
	},
};
const GATHERING_THRESHOLD = 0.5;
const MATCH_THRESHOLD = 0.6;
const MAX_KNOWN = 20;
const KNOWN_WINDOW_DAYS = 30;
const KNOWN_WINDOW_MS = KNOWN_WINDOW_DAYS * MS_PER_DAY;
const TITLE_FALLBACK_LENGTH = 60;
const EVENT_LABELS = {
	title: "The name of the event",
	date: "When the event happens: a date or a day like Thursday",
	time: "The start time",
	place: "Where the event happens",
};
const LLM_SYSTEM =
	"Extract the event from the chat message. Copy text exactly from the message. Use null when a field is absent.";
const NULLABLE_STRING = { type: ["string", "null"] };
const LLM_SCHEMA = {
	type: "object",
	properties: {
		title: NULLABLE_STRING,
		date_phrase: NULLABLE_STRING,
		time: NULLABLE_STRING,
		end_time: NULLABLE_STRING,
		place: NULLABLE_STRING,
	},
	required: ["title", "date_phrase", "time", "end_time", "place"],
};

type EventKind = EventPayload["eventKind"];
type EventSuggestion = Extract<ChatSuggestion, { kind: "event" }>;
type Flagged = {
	message: StoredMessage;
	confidence: number;
	atJfloorScore: number;
	eventKind: EventKind;
};
type Spans = Record<string, Record<string, { text: string }[]>>;
/** What the extractors found, keyed by message id. */
type Signals = {
	spans: Spans;
	llm: Map<string, unknown>;
	dates: Record<string, string | null>;
};

function noulOf(answer: Answer | undefined): number {
	return answer?.type === "noul" ? answer.noul : 0;
}

function eventKindOf(answer: Answer | undefined): EventKind {
	if (answer?.type !== "choice") return "new";
	return answer.choice === "change" || answer.choice === "cancel"
		? answer.choice
		: "new";
}

function joinPhrase(phrase: string | null, time: string | null): string {
	return [phrase, time].filter(Boolean).join(" ");
}

function spanText(spans: Spans, id: string, label: string): string | null {
	return spans[id]?.[label]?.[0]?.text ?? null;
}

function knownCriteria(candidates: KnownEvent[]): Record<string, string> {
	const criteria: Record<string, string> = {};
	for (const [index, event] of candidates.entries())
		criteria[`k${index}`] =
			`${event.payload.name} on ${event.payload.date ?? "no date"}`;
	criteria.none = "None of these";
	return criteria;
}

/** The bot cannot read the app's events, so it matches against the ones it posted itself. */
async function matchKnown(
	message: StoredMessage,
	candidates: KnownEvent[],
	systemOne: SystemOne
): Promise<Result<KnownEvent | undefined, ModelError>> {
	if (candidates.length === 0) return ok(undefined);
	const asked = await systemOne(messageState(message), {
		match: {
			type: "choice",
			instructions:
				"Does this message announce, change or cancel one of these already announced gatherings?",
			criteria: knownCriteria(candidates),
		},
	});
	if (asked.isErr()) return err(asked.error);
	const answer = asked.value.match;
	if (answer?.type !== "choice") return ok(undefined);
	const index = /^k(\d+)$/.exec(answer.choice)?.[1];
	const isConfident =
		(answer.probabilities[answer.choice] ?? 0) >= MATCH_THRESHOLD;
	return ok(
		index !== undefined && isConfident
			? candidates[Number(index)]
			: undefined
	);
}

async function detect(
	messages: StoredMessage[],
	systemOne: SystemOne
): Promise<Result<Flagged[], ModelError>> {
	const flagged: Flagged[] = [];
	for (const message of messages) {
		const asked = await systemOne(messageState(message), DETECT);
		if (asked.isErr()) return err(asked.error);
		const answers = asked.value;
		const confidence = noulOf(answers.gathering);
		if (confidence >= GATHERING_THRESHOLD)
			flagged.push({
				message,
				confidence,
				atJfloorScore: noulOf(answers.at_jfloor),
				eventKind: eventKindOf(answers.kind),
			});
	}
	return ok(flagged);
}

function dateRequests(flagged: Flagged[], signals: Signals): DateRequest[] {
	const requests: DateRequest[] = [];
	for (const { message } of flagged) {
		const base = zurichDateTime(message.sentAt);
		const extracted = signals.llm.get(message.id);
		const spanDate = spanText(signals.spans, message.id, "date");
		const llmDate = stringField(extracted, "date_phrase");
		if (spanDate)
			requests.push({
				id: `${message.id}:spans`,
				phrase: joinPhrase(
					spanDate,
					normaliseTime(
						spanText(signals.spans, message.id, "time")
					) ?? null
				),
				base,
			});
		if (llmDate)
			requests.push({
				id: `${message.id}:llm`,
				phrase: joinPhrase(
					llmDate,
					normaliseTime(stringField(extracted, "time")) ?? null
				),
				base,
			});
	}
	return requests;
}

/** One spans call and one dates call for the whole batch; the LLM runs per message. */
async function gather(
	flagged: Flagged[],
	deps: { chat: Chat; sidecar: Sidecar }
): Promise<Result<Signals, ModelError>> {
	const spans = await deps.sidecar.spans(
		flagged.map(({ message }) => ({
			id: message.id,
			text: textWithPreview(message),
			labels: EVENT_LABELS,
		}))
	);
	if (spans.isErr()) return err(spans.error);
	const llm = new Map<string, unknown>();
	for (const { message } of flagged) {
		const extracted = await deps.chat<unknown>(
			LLM_SYSTEM,
			textWithPreview(message),
			LLM_SCHEMA
		);
		if (extracted.isErr()) return err(extracted.error);
		llm.set(message.id, extracted.value);
	}
	const signals: Signals = { spans: spans.value, llm, dates: {} };
	const requests = dateRequests(flagged, signals);
	if (requests.length > 0) {
		const dates = await deps.sidecar.dates(requests);
		if (dates.isErr()) return err(dates.error);
		signals.dates = dates.value;
	}
	return ok(signals);
}

function pickDraft(
	message: StoredMessage,
	signals: Signals
): Pick<EventDraft, "date" | "time" | "endTime" | "agreed"> {
	const extracted = signals.llm.get(message.id);
	const chosen = chooseDate(
		signals.dates[`${message.id}:spans`] ?? null,
		signals.dates[`${message.id}:llm`] ?? null
	);
	// Like chooseDate: the other extractor's time counts only when the dates agree (or there is no date to disagree about).
	const isOtherTimeUsable = !chosen.date || chosen.agreed;
	const time =
		chosen.time ??
		(isOtherTimeUsable
			? (normaliseTime(stringField(extracted, "time")) ??
				normaliseTime(spanText(signals.spans, message.id, "time")))
			: undefined);
	const endTime = normaliseTime(stringField(extracted, "end_time"));
	return {
		...(chosen.date !== undefined && { date: chosen.date }),
		...(time !== undefined && { time }),
		...(endTime !== undefined && { endTime }),
		agreed: chosen.agreed,
	};
}

/** Name and place in the message's own words: the LLM's reading first, then GLiNER2's. */
function buildDraft(message: StoredMessage, signals: Signals): EventDraft {
	const extracted = signals.llm.get(message.id);
	const name = snapFirst(
		textWithPreview(message),
		stringField(extracted, "title"),
		spanText(signals.spans, message.id, "title")
	);
	const place = snapFirst(
		textWithPreview(message),
		stringField(extracted, "place"),
		spanText(signals.spans, message.id, "place")
	);
	return {
		...pickDraft(message, signals),
		...(name !== undefined && { name }),
		...(place !== undefined && { place }),
	};
}

function freshPayload(item: Flagged, draft: EventDraft): EventPayload {
	const times = fillTimes(draft.date, draft.time, draft.endTime);
	return {
		name:
			draft.name ??
			firstCodePoints(
				item.message.preview ?? item.message.text,
				TITLE_FALLBACK_LENGTH
			),
		...(times.date !== undefined && { date: times.date }),
		...(times.startTime !== undefined && { startTime: times.startTime }),
		...(times.endTime !== undefined && { endTime: times.endTime }),
		...(draft.place !== undefined && { place: draft.place }),
		eventKind: item.eventKind,
		dateAgreed: draft.agreed,
		timeGuessed: times.timeGuessed,
		atJfloorScore: item.atJfloorScore,
	};
}

function buildEvent(
	item: Flagged,
	signals: Signals,
	matched: KnownEvent | undefined,
	lookup: (ids: string[]) => StoredMessage[]
): EventSuggestion {
	const { message } = item;
	const draft = buildDraft(message, signals);
	if (!matched)
		return {
			kind: "event",
			sourceKey: sourceKey("event", [message.id]),
			confidence: item.confidence,
			citedMessages: [citedMessage(message)],
			payload: freshPayload(item, draft),
		};
	return {
		kind: "event",
		sourceKey: matched.sourceKey,
		confidence: Math.max(matched.confidence, item.confidence),
		citedMessages: mergedCitations(
			matched.citedMessageIds,
			message,
			lookup
		),
		payload: mergePayload(matched.payload, matched.baseKind, draft, item),
	};
}

/** The `known` entry a later message or run matches against. */
function knownEventOf(
	suggestion: EventSuggestion,
	postedAt: number,
	baseKind: EventKind
): KnownEvent {
	return {
		sourceKey: suggestion.sourceKey,
		postedAt,
		confidence: suggestion.confidence,
		payload: suggestion.payload,
		baseKind,
		citedMessageIds: suggestion.citedMessages.map(
			(cited) => cited.messageId
		),
	};
}

/**
 * Flags gatherings, reads title, date, time and place with two extractors, and
 * folds a message about an already announced event into that suggestion: same
 * key, cited messages added, payload fields updated. Events emitted earlier in
 * the run count as announced, so two messages about one new event merge.
 * Returns the suggestions and the `known` entries to save for later runs.
 */
export async function extractEvents(
	messages: StoredMessage[],
	deps: {
		systemOne: SystemOne;
		chat: Chat;
		sidecar: Sidecar;
		known: KnownEvent[];
		lookup: (ids: string[]) => StoredMessage[];
		now: number;
	}
): Promise<
	Result<{ suggestions: ChatSuggestion[]; known: KnownEvent[] }, ModelError>
> {
	const detected = await detect(messages, deps.systemOne);
	if (detected.isErr()) return err(detected.error);
	const flagged = detected.value;
	if (flagged.length === 0) return ok({ suggestions: [], known: [] });
	const gathered = await gather(flagged, deps);
	if (gathered.isErr()) return err(gathered.error);
	const signals = gathered.value;
	let candidates = deps.known
		.filter((event) => event.postedAt >= deps.now - KNOWN_WINDOW_MS)
		.toSorted((left, right) => right.postedAt - left.postedAt)
		.slice(0, MAX_KNOWN);
	const emitted = new Map<
		string,
		{ suggestion: EventSuggestion; known: KnownEvent }
	>();
	for (const item of flagged) {
		const matchedResult = await matchKnown(
			item.message,
			candidates,
			deps.systemOne
		);
		if (matchedResult.isErr()) return err(matchedResult.error);
		const matched = matchedResult.value;
		const suggestion = buildEvent(item, signals, matched, deps.lookup);
		const known = knownEventOf(
			suggestion,
			deps.now,
			nextBaseKind(matched?.baseKind, item.eventKind)
		);
		emitted.set(suggestion.sourceKey, { suggestion, known });
		candidates = [
			known,
			...candidates.filter(
				(event) => event.sourceKey !== suggestion.sourceKey
			),
		].slice(0, MAX_KNOWN);
	}
	const entries = [...emitted.values()];
	return ok({
		suggestions: entries.map((entry) => entry.suggestion),
		known: entries.map((entry) => entry.known),
	});
}
