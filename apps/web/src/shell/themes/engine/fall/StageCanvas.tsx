import type { Theme } from "@j-os/design-system";
import {
	createSignal,
	onCleanup,
	onMount,
	Show,
	type Accessor,
	type JSX,
} from "solid-js";

import type { Conditions, Fall, Stage } from "../look.ts";

import { createStage, type StageOptions } from "./createStage.ts";
import styles from "./StageCanvas.module.scss";

type StageCanvasProps = {
	root: HTMLElement;
	theme: Accessor<Theme>;
	now: Accessor<Date>;
	fall: Accessor<Fall | undefined>;
	conditions: Accessor<Conditions>;
	/** The landing rules; the page's by default. */
	landing?: StageOptions["landing"];
	children: (stage: Stage) => JSX.Element;
};

/** The shared canvas over the window. Its children get the stage. */
export function StageCanvas(props: StageCanvasProps) {
	let canvas: HTMLCanvasElement | undefined;
	const [stage, setStage] = createSignal<Stage | undefined>(undefined);

	onMount(() => {
		if (!canvas) return;
		const created = createStage({
			root: props.root,
			canvas,
			theme: props.theme,
			now: props.now,
			fall: props.fall,
			conditions: props.conditions,
			landing: props.landing,
		});
		setStage(created);
		onCleanup(() => {
			created.dispose();
		});
	});

	return (
		<>
			<canvas
				class={styles.canvas}
				aria-hidden="true"
				ref={(element) => {
					canvas = element;
				}}
			/>
			<Show when={stage()} keyed>
				{(current) => props.children(current)}
			</Show>
		</>
	);
}
