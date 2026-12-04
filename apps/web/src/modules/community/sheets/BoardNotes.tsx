import {
	Avatar,
	Button,
	morphPart,
	Skeleton,
	TextArea,
} from "@j-os/design-system";
import { For, Show } from "solid-js";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { TEXT_MAX } from "../../../../convex/lib/validate.ts";
import { useBoardLevel } from "../../../shared/data/boardLevel.tsx";
import { InlineError } from "../../../shared/InlineError.tsx";
import { LinkifiedText } from "../../../shared/links/LinkifiedText.tsx";
import { formatAgo } from "../../../shared/time.ts";
import { personFields } from "../fields.ts";
import { noteAuthor } from "../noteAuthor.ts";
import { useAddNote } from "../useAddNote.ts";

import styles from "./BoardNotes.module.scss";

type NoteLogEntry = NonNullable<
	NonNullable<Doc<"people">["board"]>["noteLog"]
>[number];

/** One note: its author's avatar and name (skeletons while the board list
 *  loads), when it was written, and the text. */
function NoteEntry(props: { entry: NoteLogEntry; author: string | undefined }) {
	return (
		<li class={styles.entry}>
			<Show
				when={props.author}
				fallback={<Skeleton class={styles.avatarSkeleton} />}
			>
				{(name) => <Avatar name={name()} class={styles.avatar} />}
			</Show>
			<div class={styles.entryBody}>
				<div class={styles.meta}>
					<span class={styles.author}>
						<Show
							when={props.author}
							fallback={<Skeleton width="short" />}
						>
							{(name) => name()}
						</Show>
					</span>
					<span class={styles.time}>{formatAgo(props.entry.at)}</span>
				</div>
				<p class={styles.text}>
					<LinkifiedText text={props.entry.text} />
				</p>
			</div>
		</li>
	);
}

/**
 * The board's notes on a person, as an attributed thread: who wrote each note
 * and when, oldest first, with a composer to add another. Replaces the single
 * shared free-text field where the board prefixed their own initials by hand —
 * the author is attached automatically now (whoever is signed in), so the note
 * itself carries the attribution the manual convention used to.
 */
export function BoardNotes(props: { person: Doc<"people"> }) {
	const boardLevel = useBoardLevel();
	const note = useAddNote(() => props.person._id);

	function notes() {
		return props.person.board?.noteLog ?? [];
	}

	return (
		<div class={styles.notes} {...morphPart(personFields.notes)}>
			<Show
				when={notes().length > 0}
				fallback={<p class={styles.empty}>No notes yet.</p>}
			>
				<ul class={styles.thread}>
					<For each={notes()}>
						{(entry) => (
							<NoteEntry
								entry={entry}
								author={noteAuthor(
									boardLevel.data(),
									entry.authorId
								)}
							/>
						)}
					</For>
				</ul>
			</Show>
			<div class={styles.composer}>
				<TextArea
					label="Add a note"
					labelHidden
					placeholder="Add a note…"
					autoresize
					maxLength={TEXT_MAX}
					value={note.draft()}
					onInput={(value) => {
						note.setDraft(value);
					}}
				/>
				<InlineError message={note.error()} />
				<div class={styles.composerActions}>
					<Button
						disabled={!note.draft().trim()}
						disabledReason="Write a note first"
						onClick={() => {
							note.submit();
						}}
					>
						Add note
					</Button>
				</div>
			</div>
		</div>
	);
}
