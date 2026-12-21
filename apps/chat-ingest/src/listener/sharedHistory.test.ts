import {
	DEFAULT_CONNECTION_CONFIG,
	generateRegistrationNode,
	initAuthCreds,
	proto,
} from "@whiskeysockets/baileys";
import { expect, it } from "vitest";

import { socketOptions } from "./socketOptions.ts";

// The library says no by default; patches/baileys.patch changes that.
it("tells the phone, when linking, that the bot takes history an admin shared", () => {
	const request = generateRegistrationNode(initAuthCreds(), {
		...DEFAULT_CONNECTION_CONFIG,
		...socketOptions,
	});
	const props = proto.DeviceProps.decode(
		request.devicePairingData?.deviceProps ?? new Uint8Array()
	);
	expect(props.historySyncConfig?.supportGroupHistory).toBe(true);
});
