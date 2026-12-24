import { Letterhead } from "@j-os/design-system";
import { createUniqueId, Show, type JSX } from "solid-js";

import { LOCALE } from "../../../../convex/lib/time.ts";
import { REFERRAL_MAX } from "../../../../convex/lib/validate.ts";
import { APP_NAME } from "../../../lib/constants.ts";
import type { SignUpForm } from "../signUpForm.ts";

import { Blank } from "./Blank.tsx";
import { ContactLine } from "./ContactLine.tsx";
import styles from "./Letter.module.scss";
import {
	BuiltLine,
	OpeningLine,
	PitchLine,
	StagesLine,
	WhyLine,
} from "./Paragraphs.tsx";

type LetterProps = {
	form: SignUpForm;
	/** Receives the sheet's element, so the page can read where it is. */
	sheetRef?: ((element: HTMLDivElement) => void) | undefined;
};

/** Today's date, as the letter is dated: 23 December 2026. */
function today(): string {
	return new Date().toLocaleDateString(LOCALE, {
		day: "numeric",
		month: "long",
		year: "numeric",
	});
}

/**
 * The application as a typed letter: each field is a blank in a sentence.
 * It holds no fixed ids and takes no focus, so several copies can render on
 * one page. Each paragraph lists its own wrong fields under it.
 */
export function Letter(props: LetterProps): JSX.Element {
	const ids = {
		opening: createUniqueId(),
		pitch: createUniqueId(),
		stages: createUniqueId(),
		built: createUniqueId(),
		why: createUniqueId(),
		contact: createUniqueId(),
	};

	return (
		<div class={styles.sheet} data-theme="light" ref={props.sheetRef}>
			<Letterhead.Root class={styles.mast}>
				<Letterhead.Title
					class={styles.title}
					asChild={(props) => <h1 {...props()} />}
				>
					Application to {APP_NAME}
				</Letterhead.Title>
				<Letterhead.Aside class={styles.date}>
					{today()}
				</Letterhead.Aside>
			</Letterhead.Root>

			<fieldset class={styles.fields} disabled={props.form.submitting()}>
				<p class={styles.para}>Dear {APP_NAME},</p>
				<OpeningLine form={props.form} id={ids.opening} />
				<PitchLine form={props.form} id={ids.pitch} />
				<StagesLine form={props.form} id={ids.stages} />
				<BuiltLine form={props.form} id={ids.built} />
				<WhyLine form={props.form} id={ids.why} />
				<ContactLine form={props.form} id={ids.contact} />

				<p class={styles.yours}>Yours,</p>
				<Show when={props.form.signedName() !== ""}>
					<p class={styles.sign} aria-hidden="true">
						{props.form.signedName()}
					</p>
				</Show>

				<p class={styles.referral}>
					P.S. I was referred by{" "}
					<Blank
						label="Who referred you? (optional)"
						value={props.form.fields.referral()}
						onValue={(value) => {
							props.form.fields.setReferral(value);
						}}
						placeholder="name (optional)"
						maxLength={REFERRAL_MAX}
						after="."
					/>
				</p>
			</fieldset>
		</div>
	);
}
