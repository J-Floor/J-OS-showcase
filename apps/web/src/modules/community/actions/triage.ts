import type { FunctionArgs } from "convex/server";
import { useMutation } from "convex-solidjs";
import type { ResultAsync } from "neverthrow";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { TRIAGE_BATCH_MAX } from "../../../../convex/lib/constants.ts";
import type { LifecycleEvent } from "../../../../convex/lib/lifecycleTypes.ts";
import { call, type ClientError } from "../../../lib/call.ts";
import { callInChunks } from "../../../lib/chunks.ts";

/** The tiers `SET_ROLE` can target. */
export type RoleTier = Extract<LifecycleEvent, { type: "SET_ROLE" }>["tier"];

/** What every triage action resolves to; the caller shows the failure. */
type TriageResult = ResultAsync<unknown, ClientError>;

/** What a settled triage action holds. */
export type MoveResult = Awaited<TriageResult>;

export type Triage = ReturnType<typeof useTriage>;

type TransitionEvent = FunctionArgs<typeof api.lifecycle.transition>["event"];
type ManyDecision = FunctionArgs<
	typeof api.applications.decideMany
>["decision"];

const DECIDE_FALLBACK = "Could not save that decision.";
const MOVE_FALLBACK = "Could not make that change.";

/**
 * Triage actions for the community tabs. Thin wrappers over the board-gated
 * Convex mutations. Each returns a Result so callers can `await` it (batch
 * actions send the selected rows in one batch call) and show the failure where
 * the action was taken.
 *
 * Everything that changes a person's position in the lifecycle goes through
 * `api.lifecycle.transition`, so the console cannot invent a move the machine
 * does not have.
 */
export function useTriage() {
	const decide = useMutation(api.applications.decide);
	const undeny = useMutation(api.applications.undeny);
	const transition = useMutation(api.lifecycle.transition);
	const transitionMany = useMutation(api.lifecycle.transitionMany);
	const decideMany = useMutation(api.applications.decideMany);

	function move(
		personId: Id<"people">,
		event: TransitionEvent
	): TriageResult {
		return call(transition.mutateAsync({ personId, event }), MOVE_FALLBACK);
	}

	return {
		deny: (personId: Id<"people">): TriageResult =>
			call(
				decide.mutateAsync({ personId, decision: { kind: "deny" } }),
				DECIDE_FALLBACK
			),
		makeMember: (personId: Id<"people">): TriageResult =>
			call(
				decide.mutateAsync({ personId, decision: { kind: "member" } }),
				DECIDE_FALLBACK
			),
		undeny: (personId: Id<"people">): TriageResult =>
			call(undeny.mutateAsync({ personId }), DECIDE_FALLBACK),
		kickOut: (personId: Id<"people">): TriageResult =>
			move(personId, { type: "KICK_OUT" }),
		upgradeToMember: (personId: Id<"people">): TriageResult =>
			move(personId, { type: "PROMOTE_TO_MEMBER" }),
		extendWindow: (personId: Id<"people">, until: number): TriageResult =>
			move(personId, { type: "EXTEND_WINDOW", until }),
		/** One move for several people, all or none per chunk of
		 *  TRIAGE_BATCH_MAX (`lifecycle.transitionMany`). */
		moveMany: (
			personIds: Id<"people">[],
			event: TransitionEvent
		): ResultAsync<void, ClientError> =>
			callInChunks(personIds, TRIAGE_BATCH_MAX, (chunk) =>
				call(
					transitionMany.mutateAsync({ personIds: chunk, event }),
					MOVE_FALLBACK
				)
			),
		/** One decision for several applicants, all or none per chunk
		 *  (`applications.decideMany`). */
		decideMany: (
			personIds: Id<"people">[],
			decision: ManyDecision,
			onChunkDone?: (chunk: Id<"people">[]) => void
		): ResultAsync<void, ClientError> =>
			callInChunks(
				personIds,
				TRIAGE_BATCH_MAX,
				(chunk) =>
					call(
						decideMany.mutateAsync({ personIds: chunk, decision }),
						DECIDE_FALLBACK
					),
				onChunkDone
			),
	};
}
