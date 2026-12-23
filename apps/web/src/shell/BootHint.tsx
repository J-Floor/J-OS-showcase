import { makeEventListener } from "@solid-primitives/event-listener";
import {
	createEffect,
	createMemo,
	createSignal,
	on,
	onCleanup,
	Show,
} from "solid-js";

import {
	type BootHintEvent,
	progressing,
	offline,
	transitionBootHint,
	waitOf,
} from "./bootHintMachine.ts";
import { LogoCaption } from "./LogoCaption.tsx";

const FULL_PERCENT = 100;

function loadingText(progress: number) {
	return progress < 1
		? `Loading · ${Math.round(progress * FULL_PERCENT)}%`
		: "Loading…";
}

function useBootHint(progress: () => number) {
	const [state, setState] = createSignal(
		navigator.onLine ? progressing() : offline()
	);
	function send(event: BootHintEvent) {
		setState((current) => transitionBootHint(current, event));
	}
	makeEventListener(window, "offline", () => {
		send({ type: "wentOffline" });
	});
	makeEventListener(window, "online", () => {
		send({ type: "cameOnline" });
	});
	createEffect(
		on(
			progress,
			() => {
				send({ type: "progressed" });
			},
			{ defer: true }
		)
	);
	createEffect(() => {
		const wait = waitOf(state());
		if (wait === undefined) return;
		const timer = setTimeout(() => {
			send({ type: "waited" });
		}, wait);
		onCleanup(() => {
			clearTimeout(timer);
		});
	});
	return state;
}

/** Says why the boot logo is not moving, once it has stopped for a while. */
export function BootHint(props: {
	/** The logo's progress; undefined when the logo is already full. */
	progress: number | undefined;
}) {
	// The logo never shrinks, so the percent never falls.
	const progress = createMemo<number>(
		(highest) => Math.max(highest, props.progress ?? 1),
		0
	);
	const state = useBootHint(progress);
	const caption = createMemo(() => {
		switch (state().kind) {
			case "progressing":
				return null;
			case "stalled":
				return { text: loadingText(progress()) };
			case "slow":
				return {
					text: loadingText(progress()),
					detail: "Your connection seems slow",
				};
			case "offline":
				return {
					text: "You’re offline",
					detail: "Loading continues when you’re back online",
				};
		}
	});
	return (
		<Show when={caption()}>
			{(current) => (
				<LogoCaption text={current().text} detail={current().detail} />
			)}
		</Show>
	);
}
