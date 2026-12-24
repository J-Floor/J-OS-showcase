import { Match, Show, Switch, type JSX } from "solid-js";

import { PrivacyNoticeLine } from "../../shared/publicForm/PrivacyNoticeLine.tsx";
import { SubmitErrorBanner } from "../../shared/publicForm/SubmitErrorBanner.tsx";

import { BadgeBand } from "./badge/BadgeBand.tsx";
import { BadgeFace } from "./badge/BadgeFace.tsx";
import { BadgeName } from "./badge/BadgeName.tsx";
import {
	BadgeHeading,
	BadgePill,
	BadgeText,
	BadgeUnder,
} from "./badge/BadgeText.tsx";
import styles from "./RegisterFaces.module.scss";
import type { Registration } from "./registration.ts";

const NAME_ERROR_ID = "visitor-name-error";
const NAME_ERROR_TEXT = "Write your first and last name.";
const MAIL_ERROR_ID = "visitor-mail-error";
const MAIL_ERROR_TEXT = "Enter a valid email address.";

/** What the page shows. */
export type View =
	| { kind: "missing-link" }
	| { kind: "loading" }
	| { kind: "not-found" }
	| { kind: "pending" }
	| { kind: "ended" }
	| { kind: "checked-in"; name: string }
	| { kind: "form"; name: string };

function checkedInName(view: View): string | null {
	return view.kind === "checked-in" ? view.name : null;
}

/** The first and last name on the badge, and the one error line for both:
 *  each name is invalid when it is empty, and both point to the line. */
function NameFieldsOnBadge(props: { registration: Registration }): JSX.Element {
	function firstError() {
		return props.registration.errProps(
			props.registration.errors().firstName
		);
	}
	function lastError() {
		return props.registration.errProps(
			props.registration.errors().lastName
		);
	}
	function isNameLineShown() {
		return firstError().invalid || lastError().invalid;
	}
	function nameDescribedBy() {
		return isNameLineShown() ? NAME_ERROR_ID : undefined;
	}
	return (
		<>
			<BadgeName
				label="First name"
				kind="name"
				value={props.registration.firstName()}
				placeholder="First name"
				autocomplete="given-name"
				onValueChange={(value) => {
					props.registration.setFirstName(value);
				}}
				invalid={firstError().invalid}
				describedBy={nameDescribedBy()}
				isLocked={props.registration.submitting()}
			/>
			<BadgeName
				label="Last name"
				kind="name"
				value={props.registration.lastName()}
				placeholder="Last name"
				autocomplete="family-name"
				onValueChange={(value) => {
					props.registration.setLastName(value);
				}}
				invalid={lastError().invalid}
				describedBy={nameDescribedBy()}
				isLocked={props.registration.submitting()}
			/>
			<Show when={isNameLineShown()}>
				<p id={NAME_ERROR_ID} class={styles.nameError} role="alert">
					{NAME_ERROR_TEXT}
				</p>
			</Show>
		</>
	);
}

/** The form side of the badge: the names, the email, the band that
 *  submits. Errors show only after a submit attempt. */
export function RegisterFace(props: {
	eventName: string;
	registration: Registration;
}): JSX.Element {
	function mailError() {
		return props.registration.errProps(props.registration.errors().email);
	}
	return (
		<BadgeFace
			event={props.eventName}
			isEventHeading
			label="Your badge"
			onSubmit={(event) => void props.registration.onSubmit(event)}
			onFocusIn={() => {
				props.registration.warmUp();
			}}
			band={
				<BadgeBand isBusy={props.registration.submitting()}>
					Get the Wi-Fi
				</BadgeBand>
			}
		>
			<NameFieldsOnBadge registration={props.registration} />
			<BadgeName
				label="Email"
				kind="mail"
				value={props.registration.email()}
				placeholder="you@example.com"
				autocomplete="email"
				onValueChange={(value) => {
					props.registration.setEmail(value);
				}}
				invalid={mailError().invalid}
				errorId={MAIL_ERROR_ID}
				errorText={mailError().invalid ? MAIL_ERROR_TEXT : undefined}
				describedBy={mailError().invalid ? MAIL_ERROR_ID : undefined}
				isLocked={props.registration.submitting()}
				isFocusedByTurn
			/>
			<div class={styles.refusal}>
				<SubmitErrorBanner message={props.registration.submitError()} />
			</div>
		</BadgeFace>
	);
}

/** The back of the badge after the email is sent. Its button turns the
 *  badge back to the form with every answer kept. */
export function SentFace(props: {
	eventName: string;
	email: string;
	onChange: () => void;
}): JSX.Element {
	return (
		<BadgeFace event={props.eventName}>
			<BadgeHeading>Check your email</BadgeHeading>
			<BadgeText>
				We sent a link to <strong>{props.email}</strong>. Open it on
				this phone, and your badge shows the Wi-Fi.
			</BadgeText>
			{/* oxlint-disable-next-line react/forbid-elements -- a text link on the badge's paper, as the board's; Button's look would not fit */}
			<button
				class={styles.change}
				type="button"
				onClick={() => {
					props.onChange();
				}}
			>
				Wrong address? Change it
			</button>
		</BadgeFace>
	);
}

/** The badge's front for every state that is not the form: loading, the
 *  link problems, the event over, and a member who is checked in. */
export function StatusFace(props: {
	view: View;
	eventName: string;
}): JSX.Element {
	return (
		<BadgeFace
			event={props.eventName}
			isEventHeading={props.view.kind === "loading"}
		>
			<Switch>
				<Match when={props.view.kind === "loading"}>
					<BadgeText>Loading…</BadgeText>
				</Match>
				<Match when={props.view.kind === "missing-link"}>
					<BadgeHeading>This link is missing its event</BadgeHeading>
					<BadgeText>
						Scan the event QR code again to get a working link.
					</BadgeText>
				</Match>
				<Match when={props.view.kind === "not-found"}>
					<BadgeHeading>Event not found</BadgeHeading>
					<BadgeText>
						This event link doesn't match a J floor event.
					</BadgeText>
				</Match>
				<Match when={props.view.kind === "ended"}>
					<BadgeHeading>This event has ended</BadgeHeading>
					<BadgeText>Its badges no longer open the Wi-Fi.</BadgeText>
				</Match>
				<Match when={props.view.kind === "checked-in"}>
					<BadgeHeading>You're checked in</BadgeHeading>
					<BadgeText>
						You're checked in as {checkedInName(props.view)}.
					</BadgeText>
				</Match>
			</Switch>
		</BadgeFace>
	);
}

/** What sits under the badge: the privacy line on the form, the way on when
 *  the event is over or the visitor is checked in. */
export function StatusUnder(props: { view: View }): JSX.Element {
	return (
		<Switch>
			<Match when={props.view.kind === "form"}>
				<div class={styles.privacy}>
					<PrivacyNoticeLine />
				</div>
			</Match>
			<Match when={props.view.kind === "ended"}>
				<BadgeUnder>Want to come back?</BadgeUnder>
				<BadgePill href="https://thejfloor.com">
					See what J floor is
				</BadgePill>
			</Match>
			<Match when={props.view.kind === "checked-in"}>
				<BadgePill href="/space">
					Get the Wi-Fi on the space page
				</BadgePill>
			</Match>
		</Switch>
	);
}
