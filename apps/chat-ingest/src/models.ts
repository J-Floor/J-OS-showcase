import type { Config } from "./config.ts";
import { createOllamaChat } from "./models/ollamaChat.ts";
import { createSidecar } from "./models/sidecar.ts";
import { createSystemOne } from "./models/systemOne.ts";

/** The models the bot asks: a classifier, a chat model that reads a message's fields, and two reads of the sidecar. */
export type Models = {
	decide: ReturnType<typeof createSystemOne>;
	extract: ReturnType<typeof createOllamaChat>;
	findSpans: ReturnType<typeof createSidecar>["spans"];
	readDates: ReturnType<typeof createSidecar>["dates"];
};

/** The models that run on the bot's server: Ollama for the classifier and the chat model, the Python sidecar for spans and dates. */
export function localModels(config: Config): Models {
	const sidecar = createSidecar(config.sidecarCommand);
	return {
		decide: createSystemOne(config.ollamaUrl, config.decisionModel),
		extract: createOllamaChat(config.ollamaUrl, config.chatModel),
		findSpans: sidecar.spans,
		readDates: sidecar.dates,
	};
}
