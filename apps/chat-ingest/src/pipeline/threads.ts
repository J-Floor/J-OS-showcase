import type { StoredMessage } from "../chat.ts";

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const GAP_MINUTES = 45;
const MENTION_WINDOW_HOURS = 18;
const GAP_MS = GAP_MINUTES * MS_PER_MINUTE;
const MENTION_WINDOW_MS = MENTION_WINDOW_HOURS * MS_PER_HOUR;
const LINK_ONLY = /^\s*https?:\/\/\S+\s*$/;
const MIN_REPLIES = 3;
const MIN_SENDERS = 3;
const MAX_LINK_SHARE = 0.5;

function mentionThread(
	message: StoredMessage,
	threads: StoredMessage[][]
): StoredMessage[] | undefined {
	return threads.findLast((thread) => {
		const last = thread.at(-1);
		return (
			last !== undefined &&
			message.sentAt - last.sentAt <= MENTION_WINDOW_MS &&
			thread.some((other) => message.mentions.includes(other.senderHash))
		);
	});
}

function gapThread(
	message: StoredMessage,
	current: StoredMessage[] | undefined,
	gap: number
): StoredMessage[] | undefined {
	const previous = current?.at(-1);
	return previous && message.sentAt - previous.sentAt <= gap
		? current
		: undefined;
}

/** Threads per chat: a discussion never mixes two chats. */
export function buildThreads(
	messages: StoredMessage[],
	options: { gapMs?: number } = {}
): StoredMessage[][] {
	const byChat = new Map<string, StoredMessage[]>();
	for (const message of messages)
		byChat.set(message.chatId, [
			...(byChat.get(message.chatId) ?? []),
			message,
		]);
	return [...byChat.values()].flatMap((chat) => threadsOf(chat, options));
}

/** Quotes first, then mentions, then time gaps. The export had no quotes; the live chat does. */
function threadsOf(
	messages: StoredMessage[],
	options: { gapMs?: number }
): StoredMessage[][] {
	const gap = options.gapMs ?? GAP_MS;
	const threadOf = new Map<string, StoredMessage[]>();
	const threads: StoredMessage[][] = [];
	let current: StoredMessage[] | undefined;
	const ordered = [...messages].sort(
		(left, right) => left.sentAt - right.sentAt
	);
	for (const message of ordered) {
		const quoted = message.quotedId
			? threadOf.get(message.quotedId)
			: undefined;
		const target =
			quoted ??
			mentionThread(message, threads) ??
			gapThread(message, current, gap);
		const thread: StoredMessage[] = target ?? [];
		if (!target) threads.push(thread);
		thread.push(message);
		threadOf.set(message.id, thread);
		current = thread;
	}
	return threads;
}

export function prefilterThreads(
	threads: StoredMessage[][]
): StoredMessage[][] {
	return threads.filter((thread) => {
		const senders = new Set(thread.map((message) => message.senderHash));
		const linkOnly = thread.filter((message) =>
			LINK_ONLY.test(message.text)
		).length;
		return (
			thread.length - 1 >= MIN_REPLIES &&
			senders.size >= MIN_SENDERS &&
			linkOnly / thread.length < MAX_LINK_SHARE
		);
	});
}
