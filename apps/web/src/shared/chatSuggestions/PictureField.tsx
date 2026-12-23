import { Button } from "@j-os/design-system";
import { useMutation } from "convex-solidjs";
import { createSignal, type Accessor, onCleanup, Show } from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { TV_IMAGE_ACCEPT } from "../../../convex/lib/tv/constants.ts";
import { ignoreFailure } from "../../lib/call.ts";
import { useQuery } from "../data/useQuery.ts";
import { InlineError } from "../InlineError.tsx";
import { uploadPictureFile } from "../pictureUpload.ts";
import { tvImageProblem } from "../tvImageProblem.ts";

import styles from "./PictureField.module.scss";
import {
	pictureField,
	type PictureEffect,
	type PictureEvent,
	type PictureState,
} from "./pictureField.ts";
import type { Suggestion } from "./reviewParts.tsx";

/** Why Approve is off while a chosen picture uploads. */
export const PICTURE_UPLOADING_REASON = "The picture is still uploading";

const COPY = {
	Photo: { add: "Add a photo", remove: "Remove the photo" },
	Picture: { add: "Add a picture", remove: "Remove the picture" },
} as const;

export type PictureChoice = ReturnType<typeof createPictureField>;

/** The state of a picture field and the calls its effects make: the upload, the discard, the released preview. */
function createPictureStore() {
	const generateUploadUrl = useMutation(
		api.events.generateEventPictureUploadUrl
	);
	const discardUpload = useMutation(api.events.discardEventPictureUpload);
	const [state, setState] = createSignal<PictureState>({
		kind: "untouched",
	});
	function send(event: PictureEvent): void {
		const step = pictureField.transition(state(), event);
		setState(step.state);
		for (const effect of step.effects) run(effect);
	}
	async function upload(token: number, file: File): Promise<void> {
		const uploaded = await uploadPictureFile(
			file,
			generateUploadUrl.mutateAsync({})
		);
		send(
			uploaded.match(
				(fileId): PictureEvent => ({ type: "uploaded", token, fileId }),
				(error): PictureEvent => ({
					type: "uploadFailed",
					token,
					message: error.message,
				})
			)
		);
	}
	function run(effect: PictureEffect): void {
		if (effect.type === "uploadFile") {
			void upload(effect.token, effect.file);
		} else if (effect.type === "discard") {
			ignoreFailure(discardUpload.mutateAsync({ fileId: effect.fileId }));
		} else {
			URL.revokeObjectURL(effect.preview);
		}
	}
	return { state, send };
}

/** The picture a board chooses for a suggestion. Until the board chooses or removes one, the suggestion's own picture shows, and a picture the bot adds later shows too. A chosen file previews at once and uploads in the background; `pictureId` is what Approve sends. */
export function createPictureField(row: Accessor<Suggestion>) {
	const { state, send } = createPictureStore();
	const ownUrl = useQuery(
		api.chatSuggestions.pictureUrl,
		() => ({ id: row()._id }),
		{ keepPreviousData: false }
	);
	const [refusal, setRefusal] = createSignal<string | null>(null);
	let lastToken = 0;

	onCleanup(() => {
		send({ type: "left" });
	});

	return {
		shownUrl(): string | undefined {
			const current = state();
			if (current.kind === "untouched" || current.kind === "failed")
				return ownUrl.data() ?? undefined;
			if (
				current.kind === "uploading" ||
				current.kind === "ready" ||
				current.kind === "used"
			)
				return current.preview;
			return undefined;
		},
		pictureId(): Id<"_storage"> | undefined {
			const current = state();
			if (current.kind === "ready") return current.fileId;
			if (current.kind === "untouched" || current.kind === "failed")
				return row().pictureId;
			return undefined;
		},
		problem(): string | null {
			const current = state();
			return current.kind === "failed" ? current.message : refusal();
		},
		isUploading: (): boolean => state().kind === "uploading",
		/** Whether approving now would use another picture than the suggestion's own. */
		isChanged(): boolean {
			return (
				state().kind === "uploading" ||
				this.pictureId() !== row().pictureId
			);
		},
		/** A file the board picked: refused at once when it is not a TV image, else previewed and uploaded. */
		choose(file: File): void {
			const refused = tvImageProblem(file);
			setRefusal(refused);
			if (refused) return;
			lastToken += 1;
			send({
				type: "chose",
				token: lastToken,
				preview: URL.createObjectURL(file),
				file,
			});
		},
		remove(): void {
			setRefusal(null);
			send({ type: "removed" });
		},
		/** Called once an approval went through: the uploaded picture is the event's now. */
		approved(): void {
			send({ type: "approved" });
		},
	};
}

/** The picture row of a sheet: its label, the picture as a small image, and the button that adds or removes it. */
export function PictureField(props: {
	label: keyof typeof COPY;
	picture: PictureChoice;
}) {
	let input: HTMLInputElement | undefined;
	return (
		<div class={styles.field}>
			<span class={styles.label}>{props.label}</span>
			<Show when={props.picture.shownUrl()}>
				{(url) => (
					// oxlint-disable-next-line jos/responsive-media -- an uploaded picture has one file
					<img class={styles.image} src={url()} alt={props.label} />
				)}
			</Show>
			<div class={styles.actions}>
				<input
					ref={input}
					class={styles.fileInput}
					type="file"
					accept={TV_IMAGE_ACCEPT}
					aria-label={`${props.label} file`}
					disabled={props.picture.isUploading()}
					onChange={(event) => {
						const chosen = event.currentTarget.files?.[0];
						event.currentTarget.value = "";
						if (chosen) props.picture.choose(chosen);
					}}
				/>
				<Show
					when={props.picture.shownUrl()}
					fallback={
						<Button
							variant="secondary"
							onClick={() => {
								input?.click();
							}}
						>
							{COPY[props.label].add}
						</Button>
					}
				>
					<Button
						variant="secondary"
						disabled={props.picture.isUploading()}
						disabledReason={PICTURE_UPLOADING_REASON}
						onClick={() => {
							props.picture.remove();
						}}
					>
						{COPY[props.label].remove}
					</Button>
				</Show>
			</div>
			<InlineError message={props.picture.problem()} />
		</div>
	);
}
