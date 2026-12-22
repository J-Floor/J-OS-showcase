import { describe, expect, test } from "vitest";

import type { Id } from "../../../convex/_generated/dataModel";

import {
	pictureField,
	type PictureEvent,
	type PictureState,
} from "./pictureField.ts";

const file = new File(["bytes"], "sample.png", { type: "image/png" });
const storedId = "stored1" as Id<"_storage">;
const otherId = "stored2" as Id<"_storage">;

/** One state of every kind, the uploading and ready ones on upload token 1. */
const states: Record<PictureState["kind"], PictureState> = {
	untouched: { kind: "untouched" },
	failed: {
		kind: "failed",
		message: "Could not upload the image. Try again.",
	},
	removed: { kind: "removed" },
	uploading: { kind: "uploading", token: 1, preview: "blob:first" },
	ready: { kind: "ready", token: 1, preview: "blob:first", fileId: storedId },
	used: { kind: "used", preview: "blob:first" },
	left: { kind: "left" },
};

/** One event of every type. `uploaded` and `uploadFailed` carry token 1, the token that is uploading. */
const events: Record<PictureEvent["type"], PictureEvent> = {
	chose: { type: "chose", token: 2, preview: "blob:second", file },
	uploaded: { type: "uploaded", token: 1, fileId: otherId },
	uploadFailed: { type: "uploadFailed", token: 1, message: "Try again." },
	removed: { type: "removed" },
	approved: { type: "approved" },
	left: { type: "left" },
};

/** Every state and event, with the state the machine must reach and the effects it must ask for. */
const table: [
	PictureState["kind"],
	PictureEvent["type"],
	PictureState["kind"],
	string[],
][] = [
	["untouched", "chose", "uploading", ["uploadFile"]],
	["untouched", "uploaded", "untouched", ["discard"]],
	["untouched", "uploadFailed", "untouched", []],
	["untouched", "removed", "removed", []],
	["untouched", "approved", "used", []],
	["untouched", "left", "left", []],
	["failed", "chose", "uploading", ["uploadFile"]],
	["failed", "uploaded", "failed", ["discard"]],
	["failed", "uploadFailed", "failed", []],
	["failed", "removed", "removed", []],
	["failed", "approved", "used", []],
	["failed", "left", "left", []],
	["removed", "chose", "uploading", ["uploadFile"]],
	["removed", "uploaded", "removed", ["discard"]],
	["removed", "uploadFailed", "removed", []],
	["removed", "removed", "removed", []],
	["removed", "approved", "used", []],
	["removed", "left", "left", []],
	["uploading", "chose", "uploading", ["revoke"]],
	["uploading", "uploaded", "ready", []],
	["uploading", "uploadFailed", "failed", ["revoke"]],
	["uploading", "removed", "uploading", []],
	["uploading", "approved", "uploading", []],
	["uploading", "left", "left", ["revoke"]],
	["ready", "chose", "uploading", ["discard", "revoke", "uploadFile"]],
	["ready", "uploaded", "ready", ["discard"]],
	["ready", "uploadFailed", "ready", []],
	["ready", "removed", "removed", ["discard", "revoke"]],
	["ready", "approved", "used", []],
	["ready", "left", "left", ["discard", "revoke"]],
	["used", "chose", "used", ["revoke"]],
	["used", "uploaded", "used", ["discard"]],
	["used", "uploadFailed", "used", []],
	["used", "removed", "used", []],
	["used", "approved", "used", []],
	["used", "left", "left", ["revoke"]],
	["left", "chose", "left", ["revoke"]],
	["left", "uploaded", "left", ["discard"]],
	["left", "uploadFailed", "left", []],
	["left", "removed", "left", []],
	["left", "approved", "left", []],
	["left", "left", "left", []],
];

describe("the picture field's transitions", () => {
	test.each(table)(
		"%s with %s goes to %s and asks for %j",
		(from, event, to, effects) => {
			const step = pictureField.transition(states[from], events[event]);
			expect(step.state.kind).toBe(to);
			expect(step.effects.map((effect) => effect.type)).toEqual(effects);
		}
	);

	test("a chosen file uploads under its token, with the file itself", () => {
		const step = pictureField.transition(states.untouched, events.chose);
		expect(step.effects).toEqual([{ type: "uploadFile", token: 2, file }]);
		expect(step.state).toEqual({
			kind: "uploading",
			token: 2,
			preview: "blob:second",
		});
	});

	test("an upload that finished for an earlier token is discarded and changes nothing", () => {
		const step = pictureField.transition(states.uploading, {
			type: "uploaded",
			token: 9,
			fileId: otherId,
		});
		expect(step.state).toEqual(states.uploading);
		expect(step.effects).toEqual([{ type: "discard", fileId: otherId }]);
	});

	test("a failed upload that finished for an earlier token is ignored", () => {
		const step = pictureField.transition(states.uploading, {
			type: "uploadFailed",
			token: 9,
			message: "Try again.",
		});
		expect(step.state).toEqual(states.uploading);
		expect(step.effects).toEqual([]);
	});

	test("replacing a finished upload discards the old file and revokes its preview", () => {
		const step = pictureField.transition(states.ready, events.chose);
		expect(step.effects).toEqual([
			{ type: "discard", fileId: storedId },
			{ type: "revoke", preview: "blob:first" },
			{ type: "uploadFile", token: 2, file },
		]);
	});

	test("approval keeps the uploaded file: it is not discarded when the sheet goes away", () => {
		const approved = pictureField.transition(states.ready, events.approved);
		const left = pictureField.transition(approved.state, events.left);
		expect(left.effects).toEqual([
			{ type: "revoke", preview: "blob:first" },
		]);
	});
});
