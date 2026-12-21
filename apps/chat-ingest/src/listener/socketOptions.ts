import { Browsers, type UserFacingSocketConfig } from "@whiskeysockets/baileys";

import { silentLogger } from "./quietLibraries.ts";

/** How the bot connects: silent, never shown online, recent history only. */
export const socketOptions = {
	logger: silentLogger,
	browser: Browsers.macOS("Desktop"),
	markOnlineOnConnect: false,
	syncFullHistory: false,
} satisfies Omit<UserFacingSocketConfig, "auth">;
