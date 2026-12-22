import { effectMachine } from "@j-os/machine";

import type { Id } from "../../../convex/_generated/dataModel";

// The picture a board chooses for a suggestion. Pure: no Solid, no DOM, no
// Convex. The sheet turns its events into calls and runs the effects.
// `untouched` shows the suggestion's own picture (the row's, which the bot may
// still add to); a choice or a removal takes the board's word over it.

/** Where the picture stands. `preview` is the blob: URL of a chosen file. */
export type PictureState =
	| { kind: "untouched" }
	| { kind: "failed"; message: string }
	| { kind: "removed" }
	| { kind: "uploading"; token: number; preview: string }
	| { kind: "ready"; token: number; preview: string; fileId: Id<"_storage"> }
	/** An approval took the picture: the sheet is closing and keeps it. */
	| { kind: "used"; preview: string | undefined }
	/** The sheet went away without an approval. */
	| { kind: "left" };

export type PictureEvent =
	| { type: "chose"; token: number; preview: string; file: File }
	| { type: "uploaded"; token: number; fileId: Id<"_storage"> }
	| { type: "uploadFailed"; token: number; message: string }
	| { type: "removed" }
	| { type: "approved" }
	| { type: "left" };

export type PictureEffect =
	| { type: "uploadFile"; token: number; file: File }
	| { type: "discard"; fileId: Id<"_storage"> }
	| { type: "revoke"; preview: string };

type Step = { state: PictureState; effects: PictureEffect[] };
type Event<Type extends PictureEvent["type"]> = Extract<
	PictureEvent,
	{ type: Type }
>;

function upload(event: Event<"chose">): Step {
	return {
		state: {
			kind: "uploading",
			token: event.token,
			preview: event.preview,
		},
		effects: [{ type: "uploadFile", token: event.token, file: event.file }],
	};
}

function stay(state: PictureState): Step {
	return { state, effects: [] };
}

/** An upload nobody holds any more: it is deleted, whatever state the field is in. */
function discardUpload(state: PictureState, event: Event<"uploaded">): Step {
	return { state, effects: [{ type: "discard", fileId: event.fileId }] };
}

/** A chosen file that will not be used: its preview is released. */
function dropPreview(state: PictureState, event: Event<"chose">): Step {
	return { state, effects: [{ type: "revoke", preview: event.preview }] };
}

function previewOf(state: PictureState): string | undefined {
	return state.kind === "uploading" ||
		state.kind === "ready" ||
		state.kind === "used"
		? state.preview
		: undefined;
}

/** The field goes away without an approval: a finished upload nobody uses is
 *  discarded, and a preview still shown is released. */
function leave(state: PictureState): Step {
	const preview = previewOf(state);
	const effects: PictureEffect[] = [];
	if (state.kind === "ready")
		effects.push({ type: "discard", fileId: state.fileId });
	if (preview !== undefined) effects.push({ type: "revoke", preview });
	return { state: { kind: "left" }, effects };
}

/** A kept preview goes with the approval; the sheet keeps it until it closes. */
function approve(state: PictureState): Step {
	return { state: { kind: "used", preview: previewOf(state) }, effects: [] };
}

function remove(state: PictureState): Step {
	if (state.kind !== "ready")
		return { state: { kind: "removed" }, effects: [] };
	return {
		state: { kind: "removed" },
		effects: [
			{ type: "discard", fileId: state.fileId },
			{ type: "revoke", preview: state.preview },
		],
	};
}

/** The upload that started with `event.token` is the one this field waits for. */
function isAwaited(
	state: Extract<PictureState, { kind: "uploading" }>,
	token: number
): boolean {
	return state.token === token;
}

/** Choosing a file from a field with nothing in progress: upload it. */
const chooseFresh = {
	chose: (_state: PictureState, event: Event<"chose">) => upload(event),
	uploaded: discardUpload,
	uploadFailed: "ignore",
	removed: remove,
	approved: approve,
	left: leave,
} as const;

export const pictureField = effectMachine<
	PictureState,
	PictureEvent,
	never,
	PictureEffect
>({ name: "picture field" }).on({
	untouched: chooseFresh,
	failed: { ...chooseFresh, uploaded: discardUpload },
	removed: chooseFresh,
	uploading: {
		chose: (state, event) => dropPreview(state, event),
		uploaded: (state, event) =>
			isAwaited(state, event.token)
				? {
						state: {
							kind: "ready",
							token: event.token,
							preview: previewOf(state) ?? "",
							fileId: event.fileId,
						},
						effects: [],
					}
				: discardUpload(state, event),
		uploadFailed: (state, event) =>
			isAwaited(state, event.token)
				? {
						state: { kind: "failed", message: event.message },
						effects: [{ type: "revoke", preview: state.preview }],
					}
				: stay(state),
		removed: "ignore",
		approved: "ignore",
		left: leave,
	},
	ready: {
		chose: (state, event) => ({
			state: {
				kind: "uploading",
				token: event.token,
				preview: event.preview,
			},
			effects: [
				{ type: "discard", fileId: state.fileId },
				{ type: "revoke", preview: state.preview },
				{ type: "uploadFile", token: event.token, file: event.file },
			],
		}),
		uploaded: discardUpload,
		uploadFailed: "ignore",
		removed: remove,
		approved: approve,
		left: leave,
	},
	used: {
		chose: dropPreview,
		uploaded: discardUpload,
		uploadFailed: "ignore",
		removed: "ignore",
		approved: "ignore",
		left: leave,
	},
	left: {
		chose: dropPreview,
		uploaded: discardUpload,
		uploadFailed: "ignore",
		removed: "ignore",
		approved: "ignore",
		left: "ignore",
	},
});
