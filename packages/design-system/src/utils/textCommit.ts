import { normalizeText } from "@j-os/result";

import { type CommitProps, createCommitDraft } from "./commitDraft.ts";
import { problemErrorText } from "./commitProblem.ts";

/** The commit props of a text control. `value` may be blank or null: a
 *  blank value shows as an empty field. */
type TextCommitProps<Key = unknown> = CommitProps<string, Key> & {
	value?: string | null | undefined;
	resetKey?: Key | undefined;
};

/** What a text control reads from its commit draft. */
type TextCommit = {
	/** The text the field shows. */
	shown(): string;
	/** A keystroke: changes the draft only. */
	onInput(text: string): void;
	/** Blur commits a dirty draft. */
	onBlur(): void;
	/** Enter commits a single-line draft; Escape reverts a dirty one. */
	onKeyDown(event: KeyboardEvent, isSingleLine: boolean): void;
	isDirty(): boolean;
	/** The error text for a commit problem, else `fallback`. */
	errorText(fallback?: string): string | undefined;
	/** True for a commit problem, or when the field's own `invalid` prop is set. */
	isInvalid(isInvalidProperty?: boolean): boolean;
};

const TEXT_PROBLEMS = {
	required: "Required.",
	invalid: "Enter a valid value.",
};

/** Trims the text; blank is null, so a stored `""` reads as empty. The
 *  server stores text by the same rule. */
function normalised(value: string | null | undefined): string | null {
	return normalizeText(value) ?? null;
}

/**
 * The commit draft of a text field: the draft and commit rules of
 * `createCommitDraft`, with the text rules on top. The text is trimmed, blank
 * commits null, and a required field never commits null.
 */
export function createTextCommit<Key>(props: TextCommitProps<Key>): TextCommit {
	const draft = createCommitDraft<string, string, Key>({
		committed: () => normalised(props.value),
		toDraft: (value) => value ?? "",
		fromDraft: normalised,
		props,
		resetKey: () => props.resetKey,
	});
	return {
		shown: draft.shown,
		onInput: (text) => {
			draft.edit(text);
		},
		onBlur: () => {
			draft.commit();
		},
		onKeyDown: (event, isSingleLine) => {
			// Enter during IME composition confirms the composed text, not a commit.
			if (event.key === "Enter" && isSingleLine && !event.isComposing) {
				draft.commit();
			} else if (event.key === "Escape" && draft.isDirty()) {
				draft.revert();
			}
		},
		isDirty: draft.isDirty,
		errorText: (fallback) =>
			problemErrorText(draft.problem(), TEXT_PROBLEMS, fallback),
		isInvalid: (isInvalidProperty = false) =>
			isInvalidProperty || draft.problem() !== null,
	};
}

/** A Solid event listener. Its parameter is checked bivariantly, so a handler
 *  typed for the element (`target: HTMLInputElement`) takes the event the
 *  field passes (`target: Element`). */
type Listener<EventType> = {
	bivarianceHack(event: EventType): void;
}["bivarianceHack"];
/** The bound form of a listener: `[handler, data]`. */
type BoundListener<EventType> = {
	0: {
		bivarianceHack(data: unknown, event: EventType): void;
	}["bivarianceHack"];
	1: unknown;
};

/** A consumer's Solid event handler for a text element, or none. */
type TextEventHandler<EventType extends Event> =
	| Listener<EventType>
	| BoundListener<EventType>
	| undefined;

/** A text element's blur: a committing field commits its draft, then the
 *  consumer's handler runs. `isCommitting` and `own` are read at each event. */
export function textBlurHandler(
	commit: TextCommit,
	isCommitting: () => boolean,
	own: () => TextEventHandler<FocusEvent>
): (event: FocusEvent) => void {
	return (event) => {
		if (isCommitting()) commit.onBlur();
		callEventHandler<FocusEvent>(own(), event);
	};
}

/** A text element's key press: a committing field takes the key that commits
 *  it (Enter in a single-line field) or reverts it (Escape), then the
 *  consumer's handler runs. */
export function textKeyDownHandler(
	commit: TextCommit,
	isCommitting: () => boolean,
	isSingleLine: boolean,
	own: () => TextEventHandler<KeyboardEvent>
): (event: KeyboardEvent) => void {
	return (event) => {
		if (isCommitting()) commit.onKeyDown(event, isSingleLine);
		callEventHandler<KeyboardEvent>(own(), event);
	};
}

/** Calls a Solid event handler, which may be a bound `[handler, data]` pair. */
export function callEventHandler<EventType extends Event>(
	handler: Listener<EventType> | BoundListener<EventType> | undefined,
	event: EventType
): void {
	if (typeof handler === "function") {
		handler(event);
	} else if (handler !== undefined) {
		handler[0](handler[1], event);
	}
}
