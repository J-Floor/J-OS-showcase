import { type Result, err, ok } from "neverthrow";

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

import { personForLogin } from "./currentPerson.ts";
import { entitled } from "./derive.ts";
import type { AuthError } from "./errors/auth.ts";
import type { InputError } from "./errors/input.ts";
import type { Tier } from "./lifecycleTypes.ts";
import { unwrap } from "./result.ts";
import {
	NAME_MAX,
	TEXT_MAX,
	checkLength,
	normalizeText,
	requiredText,
	withNullsCleared,
} from "./validate.ts";

/**
 * SECURITY: the server-side gate; the client role check is only UX.
 *
 * A caller must hold one of `tiers` AND be currently entitled — window open,
 * stage `onboarding` or `active`. `former` and `prospect` never pass, which is
 * what closes the hole where a kicked-out member kept their sign-in because the
 * legacy `type` field still said "member".
 *
 * Returns the validated `people` row so callers need not re-fetch it.
 *
 * Deliberately `entitled`, not `access`: the board's door override governs the
 * lock, not the app. A suspended member can still sign in; they just cannot
 * open the door.
 */
export function requireCaller(context: QueryCtx) {
	return {
		async toBeAmong(
			tiers: readonly Tier[]
		): Promise<Result<Doc<"people">, AuthError>> {
			const identity = await context.auth.getUserIdentity();
			if (!identity) return err({ type: "NotAuthenticated" });
			const person = await personForLogin(context, identity.subject);
			if (!person || !tiers.includes(person.tier)) {
				return err({ type: "Forbidden" });
			}
			return entitled(person, Date.now())
				? ok(person)
				: err({ type: "AccessExpired" });
		},
	};
}

/** The start of a core-or-board edit, inside a `can("manage").the(...)`
 *  mutation: the name is required when given, the description is trimmed
 *  (blank clears it), both are length-checked, and the patch is returned with
 *  nulls cleared and the trimmed values. */
export function authorizeEdit<Name extends "title" | "name">(
	patch: { description?: string | null | undefined } & Partial<
		Record<Name, string>
	>,
	nameField: Name
): { clean: Record<string, unknown> } {
	const refusal: InputError =
		nameField === "title"
			? { type: "TaskTitleRequired" }
			: { type: "ProjectNameRequired" };
	const name = patch[nameField];
	const description = normalizeText(patch.description);
	const clean: Record<string, unknown> = { ...patch };
	if (name !== undefined) {
		const text = unwrap(requiredText(name, refusal));
		unwrap(checkLength(text, NAME_MAX));
		clean[nameField] = text;
	}
	unwrap(checkLength(description ?? undefined, TEXT_MAX));
	if (patch.description !== undefined) clean.description = description;
	return { clean: withNullsCleared(clean) };
}
