import type { SceneSet } from "../storage.ts";

import { createLogo, div, type Scene, type SceneHandle } from "./scene.ts";

type SceneStore = {
	/** The remembered layout for a set with `count` layouts. */
	get: (count: number) => number;
	set: (index: number) => void;
};

export type SceneLayer = {
	element: HTMLElement;
	/** Shows the layer and mounts the current layout, or hides it and unmounts. */
	setActive: (isOn: boolean) => void;
	isActive: () => boolean;
	/** Next (1) or previous (-1) layout, wrapping; remembered. */
	step: (direction: -1 | 1) => void;
	stop: () => void;
};

type LayerOptions = {
	set: SceneSet;
	scenes: readonly Scene[];
	store: SceneStore;
	/** False while the power cover is on. */
	isRunning: () => boolean;
};

/** One set of layouts: a stage for the current scene with the logo always on top. */
export function createSceneLayer(options: LayerOptions): SceneLayer {
	const { set, scenes, store, isRunning } = options;
	const element = div(`tv-scene-layer tv-scene-${set}`);
	element.hidden = true;
	const stage = div("tv-scene-stage");
	element.append(stage, createLogo());
	let index = store.get(scenes.length);
	let mounted: SceneHandle | undefined;

	function unmount(): void {
		mounted?.stop();
		mounted = undefined;
		stage.textContent = "";
	}

	function mount(): void {
		unmount();
		mounted = scenes[index]?.mount(stage, {
			isVisible: () => !element.hidden && isRunning(),
		});
	}

	return {
		element,
		setActive(isOn) {
			if (isOn === !element.hidden) return;
			element.hidden = !isOn;
			if (isOn) mount();
			else unmount();
		},
		isActive: () => !element.hidden,
		step(direction) {
			index = (index + direction + scenes.length) % scenes.length;
			store.set(index);
			if (!element.hidden) mount();
		},
		stop() {
			element.hidden = true;
			unmount();
		},
	};
}
