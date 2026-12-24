import { For, Show, type JSX } from "solid-js";

import { MAX_URL_LENGTH } from "../../../../convex/lib/safeUrl.ts";
import { EMAIL_MAX, PHONE_MAX } from "../../../../convex/lib/validate.ts";
import { APP_NAME } from "../../../lib/constants.ts";
import { EXTRA_LINK_INDEXES, type SignUpForm } from "../signUpForm.ts";

import { Blank } from "./Blank.tsx";
import styles from "./Letter.module.scss";
import type { ParagraphProps } from "./Paragraphs.tsx";
import { fieldState, Problems } from "./problems.tsx";

const LINK_NAMES = ["Profile link", "Second link", "Third link", "Fourth link"];

/** The name the letter gives link `index` in its list of problems. */
function linkName(index: number): string {
	return LINK_NAMES.at(index) ?? `Link ${index + 1}`;
}

/** Link `index` shows once the one before it is filled in. */
function linkShown(form: SignUpForm, index: number): boolean {
	return form.fields.links()[index - 1].trim() !== "";
}

/** A comma while a later link shows, else the sentence ends. */
function linkAfter(form: SignUpForm, index: number): string {
	return EXTRA_LINK_INDEXES.some(
		(later) => later > index && linkShown(form, later)
	)
		? ","
		: ".";
}

/** The error line of link slot `index`, named as the letter names it. */
function linkLine(
	form: SignUpForm,
	index: number
): [name: string, message: () => string | null] {
	return [linkName(index), () => form.errors().urls[index]];
}

/** One extra link: it shows once the slot before it has a value. */
function ExtraLink(props: ParagraphProps & { index: number }): JSX.Element {
	function errors() {
		return props.form.errors();
	}
	return (
		<Show when={linkShown(props.form, props.index)}>
			{" "}
			<Blank
				label="Link to something else we should look at (optional)"
				type="url"
				value={props.form.fields.links()[props.index]}
				onValue={(value) => {
					props.form.fields.setLink(props.index, value);
				}}
				placeholder="another link (optional)"
				maxLength={MAX_URL_LENGTH}
				after={linkAfter(props.form, props.index)}
				{...fieldState(
					props.form,
					props.id,
					() => errors().urls[props.index]
				)}
			/>
		</Show>
	);
}

export function ContactLine(props: ParagraphProps): JSX.Element {
	function errors() {
		return props.form.errors();
	}
	return (
		<div class={styles.para}>
			You can write to me at{" "}
			<Blank
				label="Email"
				type="email"
				autocomplete="email"
				value={props.form.fields.email()}
				onValue={(value) => {
					props.form.fields.setEmail(value);
				}}
				placeholder="you@example.com"
				maxLength={EMAIL_MAX}
				required
				{...fieldState(props.form, props.id, () => errors().email)}
			/>{" "}
			or on WhatsApp at{" "}
			<Blank
				label="Phone (WhatsApp)"
				type="tel"
				autocomplete="tel"
				value={props.form.fields.phone()}
				onValue={(value) => {
					props.form.fields.setPhone(value);
				}}
				placeholder="+41 79 000 00 00"
				maxLength={PHONE_MAX}
				required
				after="."
				{...fieldState(props.form, props.id, () => errors().phone)}
			/>{" "}
			To see who I am, look at{" "}
			<Blank
				label="Link to your profile (LinkedIn, X, GitHub, or site)"
				type="url"
				autocomplete="url"
				value={props.form.fields.links()[0]}
				onValue={(value) => {
					props.form.fields.setLink(0, value);
				}}
				placeholder="LinkedIn, X or GitHub"
				maxLength={MAX_URL_LENGTH}
				required
				after={linkAfter(props.form, 0)}
				{...fieldState(props.form, props.id, () => errors().urls[0])}
			/>
			<For each={EXTRA_LINK_INDEXES}>
				{(index) => (
					<ExtraLink form={props.form} id={props.id} index={index} />
				)}
			</For>
			<p class={styles.note}>
				Your email will be your {APP_NAME} login, so pick one you'll
				keep.
			</p>
			<Problems
				form={props.form}
				id={props.id}
				lines={[
					["Email", () => errors().email],
					["Phone (WhatsApp)", () => errors().phone],
					...[0, ...EXTRA_LINK_INDEXES].map((index) =>
						linkLine(props.form, index)
					),
				]}
			/>
		</div>
	);
}
