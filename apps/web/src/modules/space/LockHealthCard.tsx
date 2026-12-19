import { useAction } from "convex-solidjs";
import { For, Show, createSignal, onMount, type JSX } from "solid-js";

import { api } from "../../../convex/_generated/api";
import { call } from "../../lib/call.ts";
import { createVisiblePoll } from "../../lib/createVisiblePoll.ts";

import {
	lockHealthSummary,
	lockLine,
	type DoorHealth,
	type LockHealthSummary,
} from "./lockHealth.ts";
import styles from "./LockHealthCard.module.scss";
import { SpaceCard } from "./SpaceCard.tsx";

const POLL_MS = 60_000;

/**
 * The door provider's health, checked on mount and again every `POLL_MS`
 * while the page is visible, plus straight away when the page comes back
 * into view.
 */
function createLockHealthPolling() {
	const health = useAction(api.doorHealth.doorHealth);
	const [reading, setReading] = createSignal<DoorHealth>();
	/** Why the last check failed, or null when it succeeded. */
	const [failure, setFailure] = createSignal<string | null>(null);

	async function check() {
		const result = await call(
			health.mutateAsync({}),
			"Couldn't reach the locks."
		);
		if (result.isOk()) setReading(result.value);
		setFailure(result.isErr() ? result.error.message : null);
	}

	onMount(() => {
		void check();
		createVisiblePoll(() => void check(), POLL_MS);
	});
	return { reading, failure };
}

/**
 * Diagnostics-tab card: how many of the space's smart locks are online, and for
 * each one whether it works and how full its battery is. Red when one does not
 * work. Board-only — members no longer see this on Access.
 *
 * An action, not a query, because it asks the provider — so it cannot be
 * subscribed. Instead it checks on mount and again every minute while the page
 * is visible, plus straight away when the page comes back into view. The
 * action's server-side cache keeps that from becoming one provider call per
 * viewer per minute.
 */
export function LockHealthCard(): JSX.Element {
	const { reading, failure } = createLockHealthPolling();

	function summary() {
		const data = reading();
		return data && !failure() ? lockHealthSummary(data) : undefined;
	}
	// While loading, and if the check fails, there is no summary — fall back to a
	// tone the card can still colour by.
	function tone(): LockHealthSummary["tone"] {
		return summary()?.tone ?? (failure() ? "error" : "neutral");
	}
	// The card is red only on a reading that says so, not on a failed check.
	function cardTone() {
		return failure() ? "neutral" : (reading()?.tone ?? "neutral");
	}

	return (
		<SpaceCard.Root tone={cardTone()}>
			<SpaceCard.Header title="Doors" />
			<SpaceCard.Help>
				Whether the space's smart locks work right now, and how full
				their batteries are.
			</SpaceCard.Help>
			<SpaceCard.Body>
				<div class={styles.stack} data-tone={cardTone()}>
					<div class={styles.value} data-tone={tone()}>
						<Show
							when={summary()}
							fallback={
								<span class={styles.num}>
									{failure() ? "?" : "…"}
								</span>
							}
						>
							{(loadedSummary) => (
								<>
									<span class={styles.num}>
										{loadedSummary().value}
									</span>
									<span class={styles.label}>
										doors online
									</span>
								</>
							)}
						</Show>
					</div>
					<Show when={summary() && reading()}>
						{(loaded) => (
							<ul class={styles.locks}>
								<For each={loaded().locks}>
									{(lock) => {
										const line = lockLine(lock);
										return (
											<li
												class={styles.lock}
												data-tone={line.tone}
											>
												{line.text}
											</li>
										);
									}}
								</For>
							</ul>
						)}
					</Show>
				</div>
			</SpaceCard.Body>
			<SpaceCard.Note>
				{/* The per-lock list below already names each door's state, so
				    the status line only shows until there is one. */}
				<Show when={!summary()}>
					<p class={styles.note} data-tone={tone()}>
						{failure() ?? "Checking door status…"}
					</p>
				</Show>
			</SpaceCard.Note>
		</SpaceCard.Root>
	);
}
