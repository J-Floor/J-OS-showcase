import type { Result } from "neverthrow";

import type { StoredMessage } from "../chat.ts";
import type { Found } from "../found.ts";
import { log } from "../log.ts";
import type { ModelError } from "../models/errors.ts";
import type { Parts } from "../parts.ts";
import { extractEvents } from "../pipeline/events.ts";
import { readSite } from "../sites/eventSite.ts";

import type { FeedbackCache } from "./feedback.ts";
import { knownEventsOf } from "./known.ts";
import { stage, type Stage } from "./stage.ts";

/** Found events by source key: a later one with the same key replaces an earlier one, and keeps the earlier cover when it has none. */
function byKey(found: Found[]): Found[] {
	const latest = new Map<string, Found>();
	for (const item of found) {
		const earlier = latest.get(item.suggestion.sourceKey);
		const cover = item.cover ?? earlier?.cover;
		latest.set(item.suggestion.sourceKey, {
			...item,
			...(cover !== undefined && { cover }),
		});
	}
	return [...latest.values()];
}

/** Each site reads the messages for its own event pages; the messages a site settles are not read by the models. */
async function readSites(
	messages: StoredMessage[],
	parts: Parts,
	now: number,
	feedback?: FeedbackCache
): Promise<{ found: Found[]; rest: StoredMessage[] }> {
	const known = knownEventsOf(parts.chat);
	const found: Found[] = [];
	const settled = new Set<string>();
	for (const site of parts.eventSites) {
		const reading = await readSite(site, messages, {
			known,
			now,
			lookup: parts.chat.byIds,
			fetcher: fetch,
			log,
			partnerVenues: feedback?.partnerVenues,
		});
		found.push(...reading.found);
		for (const id of reading.settled) settled.add(id);
	}
	return {
		found,
		rest: messages.filter((message) => !settled.has(message.id)),
	};
}

/** The models read the messages no site settled; `known` are the events already announced, so a message can join one. */
function askModels(
	messages: StoredMessage[],
	parts: Parts,
	options: {
		known: Found[];
		now: number;
		feedback?: FeedbackCache | undefined;
	}
): Promise<Result<Found[], ModelError>> {
	return extractEvents(messages, {
		...parts.models,
		known: [
			...options.known.flatMap((item) =>
				item.known ? [item.known] : []
			),
			...knownEventsOf(parts.chat),
		],
		lookup: parts.chat.byIds,
		now: options.now,
		feedback: options.feedback?.items,
		partnerVenues: options.feedback?.partnerVenues,
	});
}

/** The events of a batch: the sites first, then the models for the rest. A failure of either fails the stage. */
export function eventsIn(
	messages: StoredMessage[],
	parts: Parts,
	now: number,
	feedback?: FeedbackCache
): Promise<Stage> {
	return stage("events", async () => {
		const sites = await readSites(messages, parts, now, feedback);
		const models = await askModels(sites.rest, parts, {
			known: sites.found,
			now,
			feedback,
		});
		return models.map((modelled) => byKey([...sites.found, ...modelled]));
	});
}
