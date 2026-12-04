/* eslint-disable no-console -- the extractor is a CLI job; it logs stage names and error messages, never chat text */
import { loadConfig } from "../config.ts";
import { createOllamaChat } from "../models/ollamaChat.ts";
import { createSidecar } from "../models/sidecar.ts";
import { createSystemOne } from "../models/systemOne.ts";
import { postJson } from "../post.ts";
import { MessageStore } from "../store.ts";

import { runNight } from "./run.ts";

const config = loadConfig(process.env);
const store = new MessageStore(config.dbPath);

try {
	const counts = await runNight({
		store,
		systemOne: createSystemOne(config.ollamaUrl, config.decisionModel),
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
		now: Date.now(),
	});
	console.log(
		`Posted ${counts.event} events, ${counts.congrats} congrats, ${counts.opinion} opinions`
	);
} catch (error) {
	console.error(
		`Extraction run failed: ${error instanceof Error ? error.message : "unknown error"}`
	);
	process.exitCode = 1;
} finally {
	store.close();
}
