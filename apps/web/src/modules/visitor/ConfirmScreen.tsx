import type { FunctionReturnType } from "convex/server";
import { Match, Show, Switch, type JSX } from "solid-js";

import type { api } from "../../../convex/_generated/api";
import type { Wifi } from "../../../convex/lib/wifi.ts";
import type { LinkConfirmationStatus } from "../../shared/publicForm/linkConfirmation.ts";

import { BadgeFace } from "./badge/BadgeFace.tsx";
import { nameLength } from "./badge/BadgeName.tsx";
import { BadgePage } from "./badge/BadgePage.tsx";
import { BadgeHeading, BadgeText, BadgeUnder } from "./badge/BadgeText.tsx";
import { BadgeWifi, BadgeWifiBand } from "./BadgeWifi.tsx";
import styles from "./ConfirmScreen.module.scss";

/** The badge says "Visitor" beside the logo: the confirm answer has no event
 *  name. */
const BADGE_EVENT = "Visitor";

/** The guest's full name, large on the badge. It wraps between words, so its
 *  longest word sets the type size. */
function GuestName(props: { name: string }): JSX.Element {
	function longestWord(): string {
		return props.name
			.split(" ")
			.reduce(
				(longest, word) =>
					word.length > longest.length ? word : longest,
				""
			);
	}
	return (
		<h1
			class={styles.guest}
			style={{ "--badge-name-length": nameLength(longestWord()) }}
		>
			{props.name}
		</h1>
	);
}

/** The statuses of the two Wi-Fi confirm links, plus the page's own two. */
type WifiConfirmStatus = LinkConfirmationStatus<
	| FunctionReturnType<typeof api.visitors.confirmVisitor>
	| FunctionReturnType<typeof api.eventCheckIn.confirmEventInvite>
>;

/**
 * The badge an emailed confirm link lands on, for both Wi-Fi links. Once
 * verified it shows the guest's `name` (or "You're in" without one), the
 * Wi-Fi panel and the band that copies the password, then `next` (where to go
 * from here). Every other outcome is the same badge with its own words and no
 * band. The badge is one `BadgePage` from "checking" to the result, so it does
 * not remount. `expiredDetail` says how to get a fresh link.
 */
export function WifiConfirmScreen(props: {
	status: WifiConfirmStatus;
	isVerified: boolean;
	wifi: Wifi | undefined;
	name?: string | undefined;
	expiredDetail: string;
	next?: JSX.Element;
}): JSX.Element {
	return (
		<BadgePage
			isOff={props.status === "ended"}
			front={
				<BadgeFace
					event={BADGE_EVENT}
					isEventHeading={props.status === "loading"}
					band={
						<Show
							when={props.isVerified ? props.wifi : undefined}
							keyed
						>
							{(wifi) => (
								<BadgeWifiBand password={wifi.password} />
							)}
						</Show>
					}
				>
					<Switch>
						<Match when={props.status === "loading"}>
							<BadgeText>Confirming…</BadgeText>
						</Match>
						<Match when={props.isVerified}>
							<Show
								when={props.name}
								fallback={
									<BadgeHeading>You're in</BadgeHeading>
								}
								keyed
							>
								{(name) => <GuestName name={name} />}
							</Show>
							<Show when={props.wifi} keyed>
								{(wifi) => (
									<BadgeWifi
										ssid={wifi.ssid}
										password={wifi.password}
									/>
								)}
							</Show>
						</Match>
						<Match when={props.status === "expired"}>
							<BadgeHeading>This link has expired</BadgeHeading>
							<BadgeText>{props.expiredDetail}</BadgeText>
						</Match>
						<Match when={props.status === "ended"}>
							<BadgeHeading>This event has ended</BadgeHeading>
							<BadgeText>
								This event has ended — the Wi-Fi link is no
								longer active.
							</BadgeText>
						</Match>
						<Match when={props.status === "invalid"}>
							<BadgeHeading>This link isn't valid</BadgeHeading>
						</Match>
					</Switch>
				</BadgeFace>
			}
			under={
				<Show when={props.isVerified}>
					<Show when={props.wifi}>
						<BadgeUnder>
							Copy the password on this phone, or scan the code
							with another one.
						</BadgeUnder>
					</Show>
					{props.next}
				</Show>
			}
		/>
	);
}
