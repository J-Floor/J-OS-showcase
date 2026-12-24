import { useAction } from "convex-solidjs";
import { createMemo, createSignal } from "solid-js";

import { api } from "../../../convex/_generated/api";
import { MAX_LINKS } from "../../../convex/lib/safeUrl.ts";
import { call } from "../../lib/call.ts";
import type { SignUpPrefill } from "../../shared/publicForm/signUpPrefill.ts";
import type { Captcha } from "../../shared/publicForm/turnstile.ts";
import { buildLinks } from "../../shared/venture/links.ts";
import type {
	FundingStage,
	ProductStage,
	Vertical,
} from "../../shared/venture/options.ts";

import {
	isSignUpValid,
	validateSignUp,
	type SignUpValues,
} from "./signUpValidation.ts";
import {
	initialSubmission,
	submissionTransition,
	type SheetBox,
	type SubmissionEvent,
	type SubmissionState,
} from "./submissionMachine.ts";

const SUBMIT_FAILED =
	"Something went wrong submitting your application. Please try again.";

/** The ordered URL slots: the first is required, the rest reveal one at a
 *  time as the previous one gets a value. */
export const EXTRA_LINK_INDEXES = Array.from(
	{ length: MAX_LINKS - 1 },
	(_, index) => index + 1
);

/** One signal per field of the application, prefilled but always editable. */
function createSignUpFields(prefill: SignUpPrefill) {
	const [firstName, setFirstName] = createSignal(prefill.firstName ?? "");
	const [lastName, setLastName] = createSignal(prefill.lastName ?? "");
	const [email, setEmail] = createSignal(prefill.email ?? "");
	const [phone, setPhone] = createSignal("");
	const [pastBuilt, setPastBuilt] = createSignal("");
	const [ventureName, setVentureName] = createSignal("");
	const [description, setDescription] = createSignal("");
	const [productStage, setProductStage] = createSignal<ProductStage | "">("");
	const [fundingStage, setFundingStage] = createSignal<FundingStage | "">("");
	const [verticals, setVerticals] = createSignal<Vertical[]>([]);
	const [teamSize, setTeamSize] = createSignal("1");
	const [links, setLinks] = createSignal(
		Array.from({ length: MAX_LINKS }, () => "")
	);
	const [whyJoin, setWhyJoin] = createSignal("");
	const [referral, setReferral] = createSignal("");

	function setLink(index: number, value: string) {
		setLinks((prev) => {
			const next = [...prev];
			next[index] = value;
			return next;
		});
	}

	return {
		firstName,
		setFirstName,
		lastName,
		setLastName,
		email,
		setEmail,
		phone,
		setPhone,
		pastBuilt,
		setPastBuilt,
		ventureName,
		setVentureName,
		description,
		setDescription,
		productStage,
		setProductStage,
		fundingStage,
		setFundingStage,
		verticals,
		setVerticals,
		teamSize,
		setTeamSize,
		links,
		setLink,
		whyJoin,
		setWhyJoin,
		referral,
		setReferral,
	};
}

type SignUpFields = ReturnType<typeof createSignUpFields>;

function readValues(fields: SignUpFields): SignUpValues {
	return {
		firstName: fields.firstName(),
		lastName: fields.lastName(),
		email: fields.email(),
		phone: fields.phone(),
		pastBuilt: fields.pastBuilt(),
		ventureName: fields.ventureName(),
		description: fields.description(),
		productStage: fields.productStage(),
		fundingStage: fields.fundingStage(),
		verticals: fields.verticals(),
		teamSize: fields.teamSize(),
		links: fields.links(),
		whyJoin: fields.whyJoin(),
	};
}

/** The application as `submitApplication` takes it: trimmed, with the
 *  optional referral left out when blank. */
function applicationPayload(
	fields: SignUpFields,
	stages: { product: ProductStage; funding: FundingStage },
	token: string
) {
	return {
		firstName: fields.firstName().trim(),
		lastName: fields.lastName().trim(),
		email: fields.email().trim(),
		phone: fields.phone().trim(),
		pastBuilt: fields.pastBuilt().trim(),
		ventureName: fields.ventureName().trim(),
		description: fields.description().trim(),
		productStage: stages.product,
		fundingStage: stages.funding,
		vertical: fields.verticals(),
		teamSize: Number(fields.teamSize()),
		links: buildLinks(fields.links()),
		whyJoin: fields.whyJoin().trim(),
		...(fields.referral().trim() === ""
			? {}
			: { referral: fields.referral().trim() }),
		token,
	};
}

/** The name the letter is signed with: trimmed, nothing until there is one. */
function signedName(fields: SignUpFields): string {
	return [fields.firstName().trim(), fields.lastName().trim()]
		.filter((part) => part !== "")
		.join(" ");
}

/** Moves focus to the first wrong control, so the reader starts there. */
function focusFirstWrong(form: HTMLFormElement) {
	form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}

/** Puts focus back on the submit button after a refusal: everything in the
 *  form is disabled while submitting, which drops focus. */
function focusSubmit(form: HTMLFormElement) {
	form.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();
}

/** The form's answers, its validation and its submission. `send` takes the
 *  submission machine's events; the state is the one signal. `sheetBox`
 *  reads where the sheet is on screen, taken once the server accepts. */
export function createSignUpForm(
	prefill: SignUpPrefill,
	sheetBox: () => SheetBox | undefined,
	captcha: Captcha
) {
	const submit = useAction(api.applications.submitApplication);
	const fields = createSignUpFields(prefill);
	const [state, setState] = createSignal<SubmissionState>(initialSubmission);

	function send(event: SubmissionEvent) {
		setState((current) => submissionTransition(current, event));
	}

	const errors = createMemo(() => validateSignUp(readValues(fields)));
	const isValid = createMemo(() => isSignUpValid(errors()));
	function submitting() {
		const kind = state().kind;
		return kind === "submitting" || kind === "folding";
	}
	function showsErrors() {
		const current = state();
		return current.kind === "writing" && current.showsErrors;
	}
	function problem() {
		const current = state();
		return current.kind === "writing" ? current.problem : null;
	}

	/** The server or the captcha refused: show why, and put focus back on submit. */
	function refuse(form: HTMLFormElement, problem: string) {
		send({ type: "refused", problem });
		queueMicrotask(() => {
			focusSubmit(form);
		});
	}

	async function onSubmit(
		event: SubmitEvent & { currentTarget: HTMLFormElement }
	) {
		event.preventDefault();
		if (state().kind !== "writing") return;
		// Read the form before the first await: the event's target is gone after it.
		const form = event.currentTarget;
		// isValid() guarantees both stages were chosen; narrow `… | ""` -> the
		// enum type for the payload instead of casting.
		const product = fields.productStage();
		const funding = fields.fundingStage();
		if (!isValid() || product === "" || funding === "") {
			send({ type: "submit", isValid: false });
			queueMicrotask(() => {
				focusFirstWrong(form);
			});
			return;
		}

		send({ type: "submit", isValid: true });
		const token = await captcha.takeToken();
		if (token.isErr()) {
			refuse(form, SUBMIT_FAILED);
			return;
		}
		const result = await call(
			submit.mutateAsync(
				applicationPayload(fields, { product, funding }, token.value)
			),
			SUBMIT_FAILED
		);
		if (result.isErr()) {
			refuse(form, result.error.message);
			return;
		}
		send({ type: "accepted", sheet: sheetBox() });
	}

	function onFolded() {
		send({ type: "folded" });
	}

	return {
		fields,
		errors,
		isValid,
		state,
		problem,
		signedName: () => signedName(fields),
		submitting,
		showsErrors,
		onSubmit,
		onFolded,
	};
}

export type SignUpForm = ReturnType<typeof createSignUpForm>;
