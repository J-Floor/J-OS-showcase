import { postingApp } from "./app.ts";
import type { Config } from "./config.ts";
import { localModels } from "./models.ts";
import { luma } from "./sites/luma.ts";
import { whatsApp } from "./whatsapp/chat.ts";

/** What the bot is made of, one line per part. Swapping a part changes its line. */
export function partsOf(config: Config) {
	return {
		chat: whatsApp(config),
		models: localModels(config),
		eventSites: [luma],
		app: postingApp(config),
	};
}

export type Parts = ReturnType<typeof partsOf>;
