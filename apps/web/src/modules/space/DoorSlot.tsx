import {
	Icon,
	Kbd,
	LockIcon,
	ProgressButton,
	Skeleton,
	Status,
	useOverlayCovered,
	useShortcutPeek,
} from "@j-os/design-system";
import type { Hotkey } from "@tanstack/solid-hotkeys";
import { Show, createMemo, type JSX } from "solid-js";

import { type LockSlot } from "../../../convex/lib/doorLocks.ts";
import { type DoorAction } from "../../../convex/lib/doorProvider.ts";
import type { ActionDescriptor } from "../../shared/actions/shortcuts.ts";
import { slotInfo } from "../../shared/doors/lockSlots.ts";
import { ICONS } from "../../shared/icons.ts";

import { DOORS_TARGET, type DoorsTarget } from "./doorActions.ts";
import { troubleText } from "./doorCopy.ts";
import { type ResultLink, type SlotState } from "./doorSlotMachine.ts";
import {
	DOOR_BUTTON_ATTRIBUTE,
	createSides,
	createSlotFocusKeeper,
	focusShape,
} from "./doorSlotSides.ts";
import {
	EMPTY_VIEW,
	EXIT_OF,
	SIDE_ACTION,
	type ButtonMessage,
	type ButtonView,
	type Exit,
	type Side,
	isBothState,
	offerView,
	viewOf,
	warningLockOnly,
	warningShown,
} from "./doorView.ts";
import styles from "./UnlockCard.module.scss";
import { WIFI_CARD_ID } from "./WifiCard.tsx";

/** What the slot renders, and what its buttons and keys call back. */
type DoorSlotProps = {
	slot: LockSlot;
	state: () => SlotState;
	/** Who to contact for an offline lock's key box code; null when unset. */
	contacts: () => string | null;
	/** Whether the Wi-Fi card is on the page, so a result can link to it. */
	hasWifiCard: () => boolean;
	/** Whether the lock is not responding: the warning shows above the
	 *  buttons, which stay. */
	notResponding: () => boolean;
	actions: Record<DoorAction, ActionDescriptor<DoorsTarget>>;
	onPress: (action: DoorAction) => void;
	onDismiss: () => void;
};

/** The "not responding" warning above a door's buttons. Its status element is
 *  always mounted, so a screen reader announces a warning that appears in it;
 *  it is empty, and takes no space, while there is no warning. The icon is
 *  hidden from screen readers. The warning tones come from the Status
 *  component, which sets them for its children. */
function TroubleWarning(props: { text: () => string }): JSX.Element {
	return (
		<Status status="warning">
			<div
				role="status"
				class={props.text() === "" ? undefined : styles.trouble}
			>
				<Show when={props.text() !== ""}>
					<Icon>{ICONS.warning}</Icon>
					<span>{props.text()}</span>
				</Show>
			</div>
		</Status>
	);
}

/** A door whose bolt has not been read on this mount yet: a button-shaped
 *  skeleton. */
function PendingSlot(): JSX.Element {
	return (
		<div
			class={styles.pending}
			role="status"
			aria-label="Loading"
			data-door-skeleton=""
		>
			<Skeleton class={styles.doorSkeleton} />
		</div>
	);
}

/** The padlock, or the key's chip while the key is live: peeking, not covered,
 *  and its action can run now. They swap rather than share the width, as
 *  `ActionGlyph` does. The accessors keep the padlock mounted, so its shackle
 *  swings when `open` changes. */
function DoorGlyph(props: {
	open: () => boolean;
	hotkey: () => Hotkey;
	can: () => boolean;
}): JSX.Element {
	const peek = useShortcutPeek();
	const isCovered = useOverlayCovered();
	return (
		<Show
			when={peek.peeking() && !isCovered() && props.can()}
			fallback={<LockIcon open={props.open()} />}
		>
			<Kbd shortcut={props.hotkey()} inline />
		</Show>
	);
}

/** A message is a plain line, or a result's line with its Wi-Fi link. */
function messageNode(
	message: ButtonMessage | undefined,
	dismiss: () => void,
	hasWifiCard: boolean
): JSX.Element {
	return typeof message === "object"
		? resultMessage(message, dismiss, hasWifiCard)
		: message;
}

/** A result's line, with the Wi-Fi link when it carries one and the Wi-Fi
 *  card is on the page. The link scrolls that card into view and dismisses
 *  the result. */
function resultMessage(
	message: { text: string; link: ResultLink },
	dismiss: () => void,
	hasWifiCard: boolean
): JSX.Element {
	return (
		<>
			{message.text}
			<Show when={hasWifiCard && message.link !== null}>
				<>
					{" "}
					<a
						href={`#${WIFI_CARD_ID}`}
						onClick={(event) => {
							event.preventDefault();
							document
								.getElementById(WIFI_CARD_ID)
								?.scrollIntoView({
									behavior: "smooth",
									block: "center",
								});
							dismiss();
						}}
					>
						Wi-Fi details
					</a>
				</>
			</Show>
		</>
	);
}

/** One ProgressButton in its own wrapper, which carries the morph's
 *  `data-exit`. While it slides out the wrapper is inert, so no press reaches
 *  it, and its width transition ends the exit (`onExited`). The button is
 *  never remounted: only its props change. */
function SlotButton(props: {
	view: () => ButtonView | undefined;
	exit: () => Exit | undefined;
	hasWifiCard: () => boolean;
	actions: Record<DoorAction, ActionDescriptor<DoorsTarget>>;
	onDismiss: () => void;
	onExited: () => void;
}): JSX.Element {
	const view = createMemo(() => props.view() ?? EMPTY_VIEW);
	const descriptor = createMemo(() => props.actions[view().action]);
	const message = createMemo(() =>
		messageNode(view().message, props.onDismiss, props.hasWifiCard())
	);
	function isExiting(): boolean {
		return props.exit() !== undefined;
	}
	return (
		<div
			class={styles.doorRoot}
			{...{ [DOOR_BUTTON_ATTRIBUTE]: "" }}
			data-exit={props.exit()}
			inert={isExiting()}
			aria-hidden={isExiting() ? "true" : undefined}
			onTransitionEnd={(event) => {
				// Only the wrapper's own width transition ends an exit; a
				// child's transition bubbles up and does not.
				if (
					isExiting() &&
					event.target === event.currentTarget &&
					event.propertyName === "max-inline-size"
				)
					props.onExited();
			}}
		>
			<ProgressButton
				class={styles.door}
				classOverride={{ rootClass: styles.progress }}
				icon={
					<DoorGlyph
						open={() => view().open}
						hotkey={() => descriptor().hotkey}
						can={() => descriptor().can(DOORS_TARGET)}
					/>
				}
				shortcut={descriptor().hotkey}
				aria-label={view().ariaLabel}
				progress={view().progress}
				message={message()}
				onClick={view().onClick}
				onDismiss={view().onDismiss}
			>
				{view().label}
			</ProgressButton>
		</div>
	);
}

/** The warning's text for a slot: the idle text while the warning is shown,
 *  else "". The text is set only while the door is idle, so a press keeps it
 *  on screen without the screen reader announcing it again. */
function createWarningText(options: {
	state: () => SlotState;
	notResponding: () => boolean;
	contacts: () => string | null;
	label: () => string;
}): () => string {
	let idleText = "";
	return () => {
		const state = options.state();
		const isNotResponding = options.notResponding();
		if (state.kind === "idle")
			idleText = isNotResponding
				? troubleText(
						options.label(),
						warningLockOnly(state),
						options.contacts()
					)
				: "";
		return isNotResponding && warningShown(state) ? idleText : "";
	};
}

/** Renders a `SlotState` into the slot's buttons: a skeleton while the bolt is
 *  unread, otherwise one button, or Unlock and Lock side by side with the
 *  door's name above them when the position is unknown. */
export function DoorSlot(props: DoorSlotProps): JSX.Element {
	const slotReference = createSlotFocusKeeper({
		shape: () => focusShape(props.state()),
	});
	const sides = createSides(() => props.state());

	function info() {
		return slotInfo(props.slot);
	}
	function isBoth(): boolean {
		return isBothState(props.state());
	}
	function isPending(): boolean {
		return props.state().kind === "pending";
	}
	const warningText = createWarningText({
		state: () => props.state(),
		notResponding: () => props.notResponding(),
		contacts: () => props.contacts(),
		label: () => info().label,
	});
	function isMounted(side: Side): boolean {
		return (
			isBoth() || sides.survivor() === side || sides.leaving() === side
		);
	}
	function exitOf(side: Side): Exit | undefined {
		return sides.leaving() === side ? EXIT_OF[side] : undefined;
	}
	function sideView(side: Side): ButtonView | undefined {
		const state = props.state();
		if (isBothState(state) || sides.leaving() === side)
			return offerView(props, SIDE_ACTION[side], { named: false });
		if (sides.survivor() === side) return viewOf(props, state);
		return undefined;
	}

	return (
		<div class={styles.slot} ref={slotReference}>
			<TroubleWarning text={warningText} />
			<Show when={!isPending()} fallback={<PendingSlot />}>
				<Show when={isBoth() || sides.leaving() !== undefined}>
					<p
						class={styles.slotHeading}
						data-folded={isBoth() ? undefined : ""}
					>
						{info().buttonLabel}
					</p>
				</Show>
				<div class={styles.row}>
					<Show when={isMounted("first")}>
						<SlotButton
							view={() => sideView("first")}
							exit={() => exitOf("first")}
							hasWifiCard={props.hasWifiCard}
							actions={props.actions}
							onDismiss={props.onDismiss}
							onExited={() => {
								sides.exited("first");
							}}
						/>
					</Show>
					<Show when={isMounted("second")}>
						<SlotButton
							view={() => sideView("second")}
							exit={() => exitOf("second")}
							hasWifiCard={props.hasWifiCard}
							actions={props.actions}
							onDismiss={props.onDismiss}
							onExited={() => {
								sides.exited("second");
							}}
						/>
					</Show>
				</div>
			</Show>
		</div>
	);
}
