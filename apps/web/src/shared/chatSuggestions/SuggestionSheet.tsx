import {
	Accordion,
	type AskToDiscard,
	PropertyRow,
	Sheet,
} from "@j-os/design-system";
import {
	batch,
	createEffect,
	createMemo,
	createSignal,
	Match,
	on,
	onCleanup,
	Show,
	Switch,
	type Accessor,
} from "solid-js";

import { createDraftGuard } from "../entity/createDraftGuard.ts";
import type { EntitySelection } from "../entity/createEntitySelection.ts";
import type { SheetNavState } from "../entity/createSheetNav.ts";
import { EntitySheetNav } from "../entity/EntitySheetNav.tsx";
import { SheetSection } from "../entity/SheetSection.tsx";
import { ICONS } from "../icons.ts";
import type { OpenProps } from "../types.ts";

import type { SuggestionReview } from "./createSuggestionReview.ts";
import { ChangeEventPanel, NewEventPanel } from "./eventPanels.tsx";
import { CongratsPanel } from "./notePanels.tsx";
import { OpinionPanel } from "./OpinionPanel.tsx";
import type {
	KindControl,
	PanelProps,
	ReclassifiedState,
	Suggestion,
} from "./reviewParts.tsx";
import type { SuggestionKind } from "./SuggestionKindSelect.tsx";
import { eventOf, titleOf } from "./summary.ts";
import {
	type SuggestionActions,
	useSuggestionActions,
} from "./useSuggestionActions.ts";

/** Placeholder rows shown while the suggestion loads. */
function SuggestionPlaceholder() {
	return (
		<Accordion.Root multiple defaultValue={["details"]}>
			<SheetSection value="details" title="Details">
				<PropertyRow icon={ICONS.name} label="Name">
					<span>placeholder</span>
				</PropertyRow>
			</SheetSection>
		</Accordion.Root>
	);
}

/** The panel for what the suggestion is. */
function SuggestionPanel(props: Omit<PanelProps<unknown>, "payload">) {
	function congrats() {
		const payload = props.row().payload;
		return payload.kind === "congrats" ? payload.congrats : undefined;
	}
	function opinion() {
		const payload = props.row().payload;
		return payload.kind === "opinion" ? payload.opinion : undefined;
	}
	function event() {
		return eventOf(props.row());
	}
	function newEvent() {
		return event()?.eventKind === "new" ? event() : undefined;
	}
	return (
		<Switch>
			<Match when={congrats()}>
				{(current) => <CongratsPanel {...props} payload={current} />}
			</Match>
			<Match when={opinion()}>
				{(current) => <OpinionPanel {...props} payload={current} />}
			</Match>
			<Match when={newEvent()}>
				{(current) => <NewEventPanel {...props} payload={current} />}
			</Match>
			<Match when={event()}>
				{(current) => <ChangeEventPanel {...props} payload={current} />}
			</Match>
		</Switch>
	);
}

type Draft = ReturnType<typeof createDraftGuard>;

/** The arrows: off while a decision saves, and asking first when the shown suggestion has edits. */
function guardedNav(
	nav: SheetNavState,
	moveOn: (go: () => void) => void,
	isSaving: Accessor<boolean>
): SheetNavState {
	return {
		hasPrev: () => !isSaving() && nav.hasPrev(),
		hasNext: () => !isSaving() && nav.hasNext(),
		onPrev: () => {
			moveOn(nav.onPrev);
		},
		onNext: () => {
			moveOn(nav.onNext);
		},
	};
}

/** What the shown form's edits need: a guard while the form is shown, and the ways out of the sheet that ask it first. */
function createEditGuard(
	props: OpenProps & { review: SuggestionReview },
	actions: SuggestionActions
) {
	const [draft, setDraft] = createSignal<Draft>();
	let askToDiscard: AskToDiscard | undefined;

	/** Guards a form's values for as long as the form is shown: called by the
	 *  form as it is set up, so a form that takes its place starts clean. */
	function guardDraft(values: Accessor<Record<string, unknown>>): void {
		const guard = createDraftGuard({
			isOpen: () => props.open,
			values,
			onOpenChange: (isOpen) => {
				props.onOpenChange(isOpen);
			},
		});
		guard.discardRef((onDiscard, options) => {
			askToDiscard?.(onDiscard, options);
		});
		setDraft(guard);
		onCleanup(() => {
			setDraft((shown) => (shown === guard ? undefined : shown));
		});
	}

	function startDeciding(): (isDone: boolean) => void {
		const decided = props.review.startDeciding();
		// oxlint-disable-next-line solid-reactivity -- the guard of the form being saved, not of a later one
		const saved = draft();
		return (isDone) => {
			// Together: an open "Discard?" closes as the sheet moves on.
			batch(() => {
				if (isDone) saved?.release();
				decided(isDone);
			});
		};
	}

	function moveOn(go: () => void): void {
		const current = draft();
		if (current) current.moveOn(go);
		else go();
	}

	return {
		guardDraft,
		startDeciding,
		moveOn,
		isDirty: () => draft()?.dirty() === true,
		onOpenChange: (isOpen: boolean): void => {
			(draft()?.onOpenChange ?? props.onOpenChange)(isOpen);
		},
		discardRef: (ask: AskToDiscard): void => {
			askToDiscard = ask;
		},
		// oxlint-disable-next-line solid-reactivity -- the arrows read the guard when they are pressed
		nav: guardedNav(props.review.nav, moveOn, actions.pending),
	};
}

function runKindChange(
	actions: SuggestionActions,
	moveOn: (go: () => void) => void,
	args: { id: Suggestion["_id"]; kind: SuggestionKind },
	onSuccess: () => void
): void {
	moveOn(() => {
		void actions.changeKind(args).then((ok) => {
			if (ok) onSuccess();
		});
	});
}

function createKindControl(
	suggestion: Accessor<Suggestion | undefined>,
	id: Accessor<Suggestion["_id"] | undefined>,
	actions: SuggestionActions,
	moveOn: (go: () => void) => void
): KindControl {
	const [reclassified, setReclassified] =
		createSignal<ReclassifiedState | null>(null);
	createEffect(
		on(id, () => {
			setReclassified(null);
		})
	);
	function onChange(nextKind: SuggestionKind): void {
		const current = suggestion();
		if (!current || current.kind === nextKind) return;
		const from = current.kind;
		runKindChange(
			actions,
			moveOn,
			{ id: current._id, kind: nextKind },
			() => {
				setReclassified({ from, to: nextKind });
			}
		);
	}
	function onUndo(): void {
		const banner = reclassified();
		const current = suggestion();
		if (!banner || !current) return;
		runKindChange(
			actions,
			moveOn,
			{ id: current._id, kind: banner.from },
			() => {
				setReclassified(null);
			}
		);
	}
	return {
		onChange,
		isSaving: actions.pending,
		reclassified,
		onUndo,
	};
}

/**
 * The board's review sheet for one chat suggestion: what the chat said, the
 * fields to fix, then Approve or Reject (Mark done for a change or a
 * cancellation), which goes on to the next pending one. The arrows step
 * through the list the caller shows. The caller passes the live row; the panel
 * is keyed on its id, so a refetch keeps what was typed and another suggestion
 * starts fresh.
 * Everything else renders from the live row: the bot patches pending ones.
 */
export function SuggestionSheet(
	props: OpenProps & {
		suggestion: Suggestion | undefined;
		loading: boolean;
		/** The arrows, and where a decision goes on to. */
		review: SuggestionReview;
	}
) {
	const id = createMemo(() => props.suggestion?._id);
	const panelKey = createMemo(() =>
		props.suggestion
			? `${props.suggestion._id}:${props.suggestion.kind}`
			: undefined
	);
	const actions = useSuggestionActions(id);
	const edits = createEditGuard(props, actions);
	const kindControl = createKindControl(
		() => props.suggestion,
		id,
		actions,
		edits.moveOn
	);
	return (
		<Sheet.Root
			open={props.open}
			onOpenChange={edits.onOpenChange}
			confirmClose={edits.isDirty}
			discardLabel="changes"
			discardRef={edits.discardRef}
			morphId={id()}
		>
			<Sheet.Header>
				<Sheet.Title loading={props.loading}>
					{props.suggestion
						? titleOf(props.suggestion)
						: "Suggestion"}
				</Sheet.Title>
				<Sheet.HeaderActions>
					<EntitySheetNav nav={edits.nav} />
					<Sheet.Close />
				</Sheet.HeaderActions>
			</Sheet.Header>
			<Sheet.Skeleton>
				<SuggestionPlaceholder />
			</Sheet.Skeleton>
			<Show
				when={panelKey()}
				keyed
				fallback={
					<Sheet.Body loading={props.loading}>{null}</Sheet.Body>
				}
			>
				{/* oxlint-disable-next-line eslint/no-unused-vars -- Show needs the key param to rebuild */}
				{(_key) => {
					// Live row for this id; the keyed Show is disposed when the
					// id goes away, so the row is always there while it runs.
					const row = createMemo<Suggestion>(() => props.suggestion!);
					return (
						<SuggestionPanel
							row={row}
							actions={actions}
							kindControl={kindControl}
							guardDraft={edits.guardDraft}
							startDeciding={edits.startDeciding}
						/>
					);
				}}
			</Show>
		</Sheet.Root>
	);
}

/** The review sheet over a page's own selection. */
export function SuggestionReviewSheet(props: {
	selection: EntitySelection<Suggestion>;
	review: SuggestionReview;
}) {
	return (
		<SuggestionSheet
			open={props.selection.open()}
			onOpenChange={(isOpen) => {
				if (!isOpen) props.selection.close();
			}}
			suggestion={props.selection.selected()}
			loading={props.selection.loading()}
			review={props.review}
		/>
	);
}
