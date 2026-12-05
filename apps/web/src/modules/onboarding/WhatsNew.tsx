import { Button, Dialog, readStored, writeStored } from "@j-os/design-system";
import { ignore } from "@j-os/result";
import { For, createEffect, createSignal } from "solid-js";

import { api } from "../../../convex/_generated/api";
import { useAbility } from "../../lib/ability.tsx";
import { useQuery } from "../../shared/data/useQuery.ts";

import {
	APP_VERSION,
	CHANGELOG,
	type ChangeEntry,
	visibleNotes,
} from "./changelog.ts";
import { doorsIntroPending } from "./doorIntroState.ts";
import styles from "./WhatsNew.module.scss";

/** Per-device record of the last version whose notes were acknowledged. Notes
 *  are informational, so a per-browser flag is right — no schema, no round-trip.
 *  Guarded because storage can be denied (private mode, blocked cookies). */
const STORAGE_KEY = "jos:whatsNewSeen";

function readSeen(): string | null {
	return readStored("local", STORAGE_KEY).unwrapOr(null);
}

function writeSeen(version: string): void {
	// Storage denied: the dialog just shows again next load, harmless.
	ignore(writeStored("local", STORAGE_KEY, version));
}

/**
 * "What's new" on a version bump. Shown the first load AFTER a new version ships,
 * carrying the notes newer than what this browser last acknowledged.
 *
 * Deliberately NOT shown on a member's or guest's first visit from a browser
 * (an `onboarding` record and no version acknowledged here yet): every note
 * would be new to them, so the whole changelog would land on someone who has
 * just finished onboarding. Their version is recorded silently, so their first
 * genuine upgrade is what triggers this. Board and admin have no `onboarding`
 * record, so they always see it: they are its audience.
 *
 * It also waits for the one-time doors intro ({@link doorsIntroPending}): that
 * page is the first thing a person sees, and What's New decides only after it
 * has been dismissed.
 */
export function WhatsNew() {
	const state = useQuery(api.onboarding.getState, {});
	const ability = useAbility();
	const [open, setOpen] = createSignal(false);
	const [fresh, setFresh] = createSignal<ChangeEntry[]>([]);

	// Decide once, when the onboarding state first resolves. `handled` guards
	// against the query pushing later updates (a re-render must not re-open a
	// dialog the user just dismissed).
	let isHandled = false;
	createEffect(() => {
		if (isHandled) return;
		const data = state.data();
		// While the doors intro is pending, do nothing — and do NOT mark this
		// handled — so the effect runs again when the intro is dismissed (the
		// query pushes the person with `doorsIntroSeenAt` set) and decides then.
		if (!data || doorsIntroPending(data.person, Date.now())) return;
		isHandled = true;

		const seen = readSeen();
		if (seen === APP_VERSION) return;

		// A member's or guest's first visit from this browser: start from now
		// rather than replay the whole changelog. Gated on the `onboarding`
		// record, which board and admin never have, so they still get the notes.
		if (seen === null && data.person?.onboarding) {
			writeSeen(APP_VERSION);
			return;
		}

		const entries = visibleNotes(CHANGELOG, seen, ability());
		if (entries.length === 0) {
			writeSeen(APP_VERSION);
			return;
		}
		setFresh(entries);
		setOpen(true);
	});

	function dismiss(): void {
		writeSeen(APP_VERSION);
		setOpen(false);
	}

	return (
		<Dialog.Root
			open={open()}
			onOpenChange={(isOpen) => {
				if (!isOpen) dismiss();
			}}
		>
			<Dialog.Content>
				<Dialog.Header>
					<Dialog.Title>What's new</Dialog.Title>
				</Dialog.Header>
				<Dialog.Body>
					<For each={fresh()}>
						{(entry) => (
							<section class={styles.entry}>
								<h3 class={styles.entryTitle}>{entry.title}</h3>
								<ul class={styles.items}>
									<For each={entry.items}>
										{(item) => <li>{item.text}</li>}
									</For>
								</ul>
							</section>
						)}
					</For>
				</Dialog.Body>
				<Dialog.Footer>
					<Dialog.CloseTrigger
						asChild={(closeProps) => (
							<Button triggerProps={closeProps()}>Got it</Button>
						)}
					/>
				</Dialog.Footer>
			</Dialog.Content>
		</Dialog.Root>
	);
}
