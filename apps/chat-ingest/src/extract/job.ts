/* oxlint-disable eslint/no-console -- the extractor is a CLI job; it logs stage names and error messages, never chat text */
import { guarded } from "@j-os/result";
import { err, Result } from "neverthrow";

import { describeConfigError, loadConfig } from "../config.ts";
import { unexpected } from "../errors.ts";
import { hashOf } from "../listener/toStoredMessage.ts";
import { createOllamaChat } from "../models/ollamaChat.ts";
import { createSidecar } from "../models/sidecar.ts";
import { createSystemOne } from "../models/systemOne.ts";
import { postJson } from "../post.ts";
import { MessageStore } from "../store.ts";

import { describeRunError, runNight } from "./run.ts";

/** The run's summary line, or the reason it failed. The store is closed whatever happens. */
export async function extractJob(
	environment: Record<string, string | undefined>,
	night: typeof runNight = runNight
): Promise<Result<string, string>> {
	const loaded = loadConfig(environment);
	if (loaded.isErr()) return err(describeConfigError(loaded.error));
	const config = loaded.value;
	const opened = Result.fromThrowable(
		() => new MessageStore(config.dbPath),
		unexpected
	)();
	if (opened.isErr()) return err(describeRunError(opened.error));
	const store: MessageStore = opened.value;
	const counts = await guarded(
		() =>
			night({
				store,
				systemOne: createSystemOne(
					config.ollamaUrl,
					config.decisionModel
				),
				chat: createOllamaChat(config.ollamaUrl, config.chatModel),
				sidecar: createSidecar(config.sidecarCommand),
				post: (path, body) =>
					postJson(
						`${config.convexSiteUrl}${path}`,
						config.ingestSecret,
						body
					),
				log: (message) => {
					console.error(message);
				},
				nameOfMention: (digits) =>
					store.nameOfSender(
						hashOf(config.senderSalt, `${digits}@lid`)
					),
				now: Date.now(),
			}),
		unexpected
	);
	store.close();
	return counts
		.map(
			(done) =>
				`Posted ${done.event} events, ${done.congrats} congrats, ${done.opinion} opinions`
		)
		.mapErr(describeRunError);
}
