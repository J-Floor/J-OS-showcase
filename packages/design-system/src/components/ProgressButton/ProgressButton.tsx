import clsx from "clsx";
import {
	createComputed,
	createEffect,
	on,
	onCleanup,
	Show,
	splitProps,
	type JSX,
} from "solid-js";

import {
	getPartStyles,
	type WithPartClasses,
} from "../../utils/partStyling.ts";
import { type DistributiveOmit } from "../../utils/types.ts";
import { Button, type ButtonProps } from "../Button/Button.tsx";

import styles from "./ProgressButton.module.scss";

export type ProgressTone = "neutral" | "success" | "warning" | "error";

/** How far an action has got. `busy`: under way, length unknown.
 *  `running`: under way for a known `durationMs`. `done`: over, in a tone;
 *  with `durationMs` the result itself runs out (an opening window). */
export type ButtonProgress =
	| { state: "busy" }
	| { state: "running"; durationMs: number }
	| { state: "done"; tone: ProgressTone; durationMs?: number | undefined };

export type ProgressButtonProps = DistributiveOmit<
	ButtonProps,
	"classOverride" | "isLoading"
> & {
	/** The button's prefix icon; it stays visible, centred, while busy. */
	icon?: JSX.Element;
	progress?: ButtonProgress | undefined;
	/** Beside the ring while busy or running; over the button when done. May hold a link. */
	message?: JSX.Element;
	/** When set and progress is `done`, the button stays operable and a click calls this instead of `onClick`. */
	onDismiss?: (() => void) | undefined;
} & WithPartClasses<"root" | "message">;

/**
 * Focus that was on the root's button when `active` turned on goes back to it
 * when `active` turns off, unless focus has since moved somewhere real.
 */
function returnFocus(
	isActive: () => boolean,
	root: () => HTMLElement | undefined
): void {
	let wasFocused = false;
	// Before the DOM turns inert: remember whether focus was on the button.
	createComputed(
		on(isActive, (isOn) => {
			if (isOn) wasFocused = !!root()?.contains(document.activeElement);
		})
	);
	createEffect(
		on(
			isActive,
			(isOn) => {
				if (isOn || !wasFocused) return;
				wasFocused = false;
				const focused = document.activeElement;
				if (focused && focused !== document.body) return;
				const button = root()?.firstElementChild;
				if (button instanceof HTMLElement) button.focus();
			},
			{ defer: true }
		)
	);
}

function toneOf(
	progress: ButtonProgress | undefined
): ProgressTone | undefined {
	return progress?.state === "done" ? progress.tone : undefined;
}

function durationOf(progress: ButtonProgress | undefined): number | undefined {
	return progress && progress.state !== "busy"
		? progress.durationMs
		: undefined;
}

/** A done button with an `onDismiss` stays operable: its click dismisses. */
function dismissable(
	progress: ButtonProgress | undefined,
	onDismiss: (() => void) | undefined
): boolean {
	return progress?.state === "done" && onDismiss !== undefined;
}

/**
 * Keeps `--message-width` on the root at the width of the message's text, once
 * the DOM shows a new message or progress. Returns the ref for that text, so
 * the circle can open to exactly the message's width.
 */
function measureMessage(
	root: () => HTMLElement | undefined,
	message: () => JSX.Element,
	progress: () => ButtonProgress | undefined
): (element: HTMLElement) => void {
	let text: HTMLElement | undefined;
	let isDisposed = false;
	onCleanup(() => {
		isDisposed = true;
	});
	createEffect(
		on([message, progress], () => {
			queueMicrotask(() => {
				const element = root();
				if (isDisposed || !element || !text) return;
				const width = text.getBoundingClientRect().width;
				element.style.setProperty("--message-width", `${width}px`);
			});
		})
	);
	return (element) => {
		text = element;
		onCleanup(() => {
			if (text === element) text = undefined;
		});
	};
}

/**
 * Both live regions stay mounted so a tone change never swaps a region's role
 * under a screen reader: the message speaks in the one its tone calls for, the
 * other stays empty.
 */
function MessageRegions(props: {
	message: JSX.Element;
	active: boolean;
	tone: ProgressTone | undefined;
	remember: (element: HTMLElement) => void;
}): JSX.Element {
	return (
		<>
			<span role="status">
				<Show when={props.active && props.tone !== "error"}>
					<span class={styles.messageText} ref={props.remember}>
						{props.message}
					</span>
				</Show>
			</span>
			<span role="alert">
				<Show when={props.active && props.tone === "error"}>
					<span class={styles.messageText} ref={props.remember}>
						{props.message}
					</span>
				</Show>
			</span>
		</>
	);
}

/**
 * A `Button` that shows its action's progress. Busy or running, it shrinks
 * to a circle around its icon, its fill becomes a ring (spinning while busy,
 * filling over `durationMs` while running) and the message sits beside it.
 * Done, it grows back to its idle width in the tone's colour with the
 * message in place of its label; a `durationMs` drains it. While progress is
 * set the button is inert and hidden from assistive tech, unless a done
 * button has an `onDismiss` to stay operable: the message carries what it is
 * doing, in a status live region, or an alert one for an error.
 * Focus that was on the button comes back to it when the progress ends.
 *
 * The root hugs the button. To fill a container, size the root
 * (`classOverride.rootClass`) and give the button `inline-size: 100%`.
 */
export function ProgressButton(props: ProgressButtonProps): JSX.Element {
	const [local, rest] = splitProps(props, [
		"icon",
		"progress",
		"message",
		"onDismiss",
		"children",
		"onClick",
		"classOverride",
	]);
	let root: HTMLDivElement | undefined;

	function isActive(): boolean {
		return local.progress !== undefined;
	}

	function isDismissable(): boolean {
		return dismissable(local.progress, local.onDismiss);
	}

	function tone(): ProgressTone | undefined {
		return toneOf(local.progress);
	}

	function durationMs(): number | undefined {
		return durationOf(local.progress);
	}

	const rememberMessageText = measureMessage(
		() => root,
		// tsgolint-disable-next-line solid-reactivity -- read inside measureMessage's tracked effect
		() => local.message,
		// tsgolint-disable-next-line solid-reactivity -- read inside measureMessage's tracked effect
		() => local.progress
	);

	// tsgolint-disable-next-line solid-reactivity -- the accessor is read inside tracked scopes
	returnFocus(isActive, () => root);

	return (
		<div
			ref={root}
			class={clsx(styles.root, getPartStyles(styles, local, "root"))}
			data-progress={local.progress?.state ?? "idle"}
			data-tone={tone()}
			data-timed={durationMs() === undefined ? undefined : ""}
			style={
				durationMs() === undefined
					? {}
					: { "--progress-duration": `${durationMs()}ms` }
			}
		>
			<Button
				{...rest}
				class={clsx(styles.button, rest.class)}
				classOverride={{ contentClass: styles.content }}
				inert={isActive() && !isDismissable()}
				aria-hidden={
					isActive() && !isDismissable() ? "true" : undefined
				}
				onClick={(event) => {
					if (isDismissable()) local.onDismiss?.();
					else if (!isActive()) void local.onClick?.(event);
				}}
			>
				{local.icon}
				<span class={styles.label}>{local.children}</span>
			</Button>
			<span
				class={clsx(
					styles.message,
					getPartStyles(styles, local, "message")
				)}
			>
				<MessageRegions
					message={local.message}
					active={isActive()}
					tone={tone()}
					remember={rememberMessageText}
				/>
			</span>
		</div>
	);
}
