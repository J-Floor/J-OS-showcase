import { QrCode } from "@ark-ui/solid/qr-code";
import type { JSX } from "solid-js";

import type { Wifi } from "../../../convex/lib/wifi.ts";
import { createCopyFeedback } from "../../shared/createCopyFeedback.ts";
import { wifiQrPayload } from "../../shared/wifi/wifi.ts";

import { BadgeBand } from "./badge/BadgeBand.tsx";
import styles from "./BadgeWifi.module.scss";

/** The light panel on the badge: the code, the network's name, and the
 *  password as dots. The password is only in the QR code, never as text. */
export function BadgeWifi(props: Wifi): JSX.Element {
	return (
		<div class={styles.wifi}>
			<QrCode.Root value={wifiQrPayload(props)}>
				<QrCode.Frame class={styles.qr}>
					<QrCode.Pattern />
				</QrCode.Frame>
			</QrCode.Root>
			<dl class={styles.details}>
				<dt>Network</dt>
				<dd>{props.ssid}</dd>
				<dt>Password</dt>
				<dd>
					<span class={styles.dots} aria-hidden="true">
						••••••••
					</span>
					<span class={styles.hidden}>Hidden</span>
				</dd>
			</dl>
		</div>
	);
}

/** The band that copies the password. The clipboard gets it; the screen
 *  shows "Copied" for a moment, and a status region announces it. */
export function BadgeWifiBand(props: { password: string }): JSX.Element {
	const { copied, copy } = createCopyFeedback(() => props.password);
	return (
		<>
			<BadgeBand type="button" onClick={copy}>
				{copied() ? "Copied" : "Copy password"}
			</BadgeBand>
			<span role="status" class={styles.hidden}>
				{copied() ? "Copied" : ""}
			</span>
		</>
	);
}
