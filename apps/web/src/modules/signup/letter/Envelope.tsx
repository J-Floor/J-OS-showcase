import { ADDRESS } from "@j-os/address";
import { Logo } from "@j-os/design-system";
import { Show, type JSX } from "solid-js";

import { LOCALE } from "../../../../convex/lib/time.ts";
import { APP_NAME } from "../../../lib/constants.ts";

import styles from "./Envelope.module.scss";

/** How the envelope is postmarked. `dated` stamps today's date, for an
 *  application confirmed just now; `undated` stamps no date, for one that was
 *  confirmed before; `none` leaves the envelope unstamped. */
type Postmark = "none" | "undated" | "dated";

type EnvelopeProps = {
	/** The sender, written in the corner; absent on the confirmation page. */
	from?: { name: string; email: string } | undefined;
	postmark?: Postmark | undefined;
};

/** The postmark's date, as the board writes it: 23/12/26. */
function postmarkDate(): string {
	return new Date().toLocaleDateString(LOCALE, {
		day: "2-digit",
		month: "2-digit",
		year: "2-digit",
	});
}

/** The envelope's address side: the stamp, the address and, once it is
 *  confirmed, the postmark. */
export function Envelope(props: EnvelopeProps): JSX.Element {
	return (
		<div class={styles.envelope} data-theme="light">
			<div class={styles.front}>
				<Show when={props.from} keyed>
					{(from) => (
						<div class={styles.from}>
							<Show when={from.name !== ""}>
								<span>{from.name}</span>
								<br />
							</Show>
							<span>{from.email}</span>
						</div>
					)}
				</Show>
				<div class={styles.stamp}>
					<div class={styles.stampFace}>
						<Logo class={styles.stampMark} />
					</div>
				</div>
				<div class={styles.to}>
					{APP_NAME}
					<br />
					To the board
					<br />
					{ADDRESS.street}
					<br />
					{ADDRESS.postalCode} {ADDRESS.city}
					<br />
					{ADDRESS.country}
				</div>
				<Show when={(props.postmark ?? "none") !== "none"}>
					<svg
						class={styles.postmark}
						viewBox="0 0 270 120"
						fill="none"
						stroke="currentColor"
						stroke-width="3"
						role="img"
						aria-label="Postmarked"
					>
						<path d="M4 34q14-12 28 0t28 0 28 0 28 0 28 0M4 54q14-12 28 0t28 0 28 0 28 0 28 0M4 74q14-12 28 0t28 0 28 0 28 0 28 0M4 94q14-12 28 0t28 0 28 0 28 0 28 0" />
						<circle cx="206" cy="60" r="55" />
						<circle cx="206" cy="60" r="38" />
						<Show when={props.postmark === "dated"}>
							<text
								class={styles.postmarkDate}
								x="206"
								y="65"
								text-anchor="middle"
								font-size="13"
								font-weight="600"
								fill="currentColor"
								stroke="none"
							>
								{postmarkDate()}
							</text>
						</Show>
					</svg>
				</Show>
			</div>
		</div>
	);
}
