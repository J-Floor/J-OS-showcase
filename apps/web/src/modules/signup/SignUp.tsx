import { Spinner } from "@j-os/design-system";
import { useLocation } from "@solidjs/router";
import { onMount, Show } from "solid-js";

import { prefersReducedMotion } from "../../lib/prefersReducedMotion.ts";
import { HomeLink, PaperPage } from "../../shared/paper/PaperPage.tsx";
import { PrivacyNoticeLine } from "../../shared/publicForm/PrivacyNoticeLine.tsx";
import type { SignUpPrefill } from "../../shared/publicForm/signUpPrefill.ts";
import { SubmitErrorBanner } from "../../shared/publicForm/SubmitErrorBanner.tsx";
import { createCaptcha } from "../../shared/publicForm/turnstile.ts";

import { Envelope } from "./letter/Envelope.tsx";
import { FoldingLetter } from "./letter/FoldingLetter.tsx";
import { Letter } from "./letter/Letter.tsx";
import styles from "./SignUp.module.scss";
import { createSignUpForm, type SignUpForm } from "./signUpForm.ts";
import type { SheetBox } from "./submissionMachine.ts";

/** What the applicant sees once the form is sent: the application is not
 *  sent until they click the link in the email. Its heading takes focus as
 *  soon as this screen mounts, so focus is never lost while the letter
 *  folds, and stays there at "sent". */
function SubmittedNotice(props: { email: string; revealing: boolean }) {
	let heading: HTMLHeadingElement | undefined;
	onMount(() => {
		heading?.focus({ preventScroll: true });
	});
	return (
		<div
			class={styles.after}
			classList={{ [styles.reveal]: props.revealing }}
		>
			<h1 ref={heading} tabIndex={-1}>
				Click the button in the email to send your application
			</h1>
			<p class={styles.lead}>
				We've sent a confirmation link to {props.email}. Click it to
				send your application to the board.{" "}
				<strong>Your application is NOT SENT yet.</strong>
			</p>
			<p class={styles.lead}>
				Already have access, or an application in review? The email
				tells you what to do instead.
			</p>
		</div>
	);
}

/** The screen after "Submit": the letter folds into the envelope, then the
 *  same envelope stays in place as "sent". Mounted without a sheet (reduced
 *  motion), there is nothing to fold, so the page goes to its top itself. */
function AfterSend(props: { form: SignUpForm; sheet: SheetBox | undefined }) {
	function from() {
		return {
			name: props.form.signedName(),
			email: props.form.fields.email().trim(),
		};
	}
	onMount(() => {
		if (props.sheet === undefined) window.scrollTo(0, 0);
	});
	return (
		<>
			<HomeLink />
			<Show
				when={props.sheet}
				keyed
				fallback={<Envelope from={from()} />}
			>
				{(sheet) => (
					<FoldingLetter
						sheet={sheet}
						letter={() => <Letter form={props.form} />}
						envelope={<Envelope from={from()} />}
						onFolded={props.form.onFolded}
					/>
				)}
			</Show>
			<SubmittedNotice
				email={props.form.fields.email().trim()}
				revealing={props.sheet !== undefined}
			/>
		</>
	);
}

/**
 * Public, unauthenticated `/sign-up` page: the application as a letter to
 * the board. It verifies the submitter with invisible Cloudflare Turnstile and
 * submits via the `applications.submitApplication` action.
 */
export function SignUp() {
	// Visitors converting to full applicants arrive with their name + email
	// already known (passed as router navigation state); prefill but keep
	// every field editable.
	const nav = useLocation<SignUpPrefill>();
	let sheet: HTMLDivElement | undefined;
	/** Where the sheet is now, or nothing when motion is reduced. */
	function sheetBox(): SheetBox | undefined {
		if (prefersReducedMotion() || sheet === undefined) return undefined;
		const { left, top, width, height } = sheet.getBoundingClientRect();
		return { left, top, width, height };
	}
	const captcha = createCaptcha("signup");
	const form = createSignUpForm(nav.state ?? {}, sheetBox, captcha);

	function writing() {
		const kind = form.state().kind;
		return kind === "writing" || kind === "submitting";
	}
	function foldingSheet(): SheetBox | undefined {
		const current = form.state();
		return current.kind === "folding" ? current.sheet : undefined;
	}

	return (
		<PaperPage photo="arrival" folding={form.state().kind === "folding"}>
			<Show
				when={writing()}
				fallback={<AfterSend form={form} sheet={foldingSheet()} />}
			>
				<form
					class={styles.form}
					onFocusIn={() => {
						captcha.warmUp();
					}}
					onSubmit={(event) => void form.onSubmit(event)}
					noValidate
				>
					<Letter
						form={form}
						sheetRef={(element) => {
							sheet = element;
						}}
					/>

					<SubmitErrorBanner message={form.problem()} />

					<div class={styles.foot}>
						{/* oxlint-disable-next-line react/forbid-elements -- the board's submit pill in the letter palette; Button's pill variant has other colours and font */}
						<button
							type="submit"
							class={styles.pill}
							aria-busy={form.submitting()}
							disabled={form.submitting()}
						>
							<Show when={form.submitting()}>
								<Spinner />
							</Show>
							Submit application
						</button>
						<Show when={form.showsErrors() && !form.isValid()}>
							<p class={styles.err}>
								Your letter still has blanks. They are marked in
								red.
							</p>
						</Show>
						<PrivacyNoticeLine />
					</div>
				</form>
			</Show>
		</PaperPage>
	);
}
