import { useAction } from "convex-solidjs";
import type { FunctionReturnType } from "convex/server";
import { createMemo, createSignal, type Accessor } from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { call } from "../../lib/call.ts";
import { createFieldErrors } from "../../shared/fieldErrors.ts";
import { emailError } from "../../shared/publicForm/isValidEmail.ts";
import type { Captcha } from "../../shared/publicForm/turnstile.ts";

const REGISTER_FAILED = "Something went wrong registering. Please try again.";

export type RegisterOutcome = FunctionReturnType<
	typeof api.visitors.registerVisitor
>["status"];

/** The visitor form: its fields, validation, and the Turnstile-gated
 *  registration it submits. */
export function createRegistration(options: {
	eventId: Accessor<string | null>;
	captcha: Captcha;
}) {
	const register = useAction(api.visitors.registerVisitor);
	const [firstName, setFirstName] = createSignal("");
	const [lastName, setLastName] = createSignal("");
	const [email, setEmail] = createSignal("");

	const [showErrors, setShowErrors] = createSignal(false);
	const [submitting, setSubmitting] = createSignal(false);
	const [submitError, setSubmitError] = createSignal<string | null>(null);
	const [outcome, setOutcome] = createSignal<RegisterOutcome | null>(null);

	const errors = createMemo(() => ({
		firstName: firstName().trim() === "" ? "Required." : null,
		lastName: lastName().trim() === "" ? "Required." : null,
		email: emailError(email()),
	}));

	const { errProps } = createFieldErrors(showErrors);

	const isValid = createMemo(() => {
		const fieldErrors = errors();
		return (
			!fieldErrors.firstName &&
			!fieldErrors.lastName &&
			!fieldErrors.email
		);
	});

	async function onSubmit(submitEvent: Event) {
		submitEvent.preventDefault();
		if (submitting()) return;
		setSubmitError(null);
		setShowErrors(true);
		if (!isValid()) return;
		const id = options.eventId();
		if (!id) return;

		setSubmitting(true);
		const token = await options.captcha.takeToken();
		if (token.isErr()) {
			setSubmitError(REGISTER_FAILED);
			setSubmitting(false);
			return;
		}
		const result = await call(
			register.mutateAsync({
				eventId: id as Id<"events">,
				firstName: firstName().trim(),
				lastName: lastName().trim(),
				email: email().trim(),
				token: token.value,
			}),
			REGISTER_FAILED
		);
		setSubmitting(false);
		if (result.isErr()) {
			setSubmitError(result.error.message);
			return;
		}
		setOutcome(result.value.status);
	}

	/** Turns the badge back to the form, every answer kept. */
	function again() {
		setOutcome(null);
	}

	return {
		firstName,
		setFirstName,
		lastName,
		setLastName,
		email,
		setEmail,
		warmUp: options.captcha.warmUp,
		submitting,
		submitError,
		outcome,
		errors,
		errProps,
		onSubmit,
		again,
	};
}

export type Registration = ReturnType<typeof createRegistration>;
