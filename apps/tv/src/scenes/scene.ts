import { createElement } from "../dom.ts";

import { noop, startPainter, type Draw } from "./canvas.ts";

export type SceneHandle = { stop: () => void };

/** The handle of a scene with nothing running to stop (pure CSS animation). */
export const NO_HANDLE: SceneHandle = { stop: noop };

type SceneContext = {
	/** False while the layer is hidden or the power cover is on. */
	isVisible: () => boolean;
};

/** One layout: builds its DOM inside `parent` and returns what is needed to tear it down. */
export type Scene = {
	name: string;
	mount: (parent: HTMLElement, context: SceneContext) => SceneHandle;
};

export function div(className: string): HTMLElement {
	return createElement("div", className);
}

/** `count` empty children with one class; `:nth-child` rules in CSS give each its own look. Use inside a dedicated container so the numbering starts at 1. */
export function repeat(
	parent: HTMLElement,
	className: string,
	count: number
): void {
	for (let index = 0; index < count; index += 1)
		parent.append(div(className));
}

/** The scene's own full-size container; CSS scopes on `.tv-<name>`. */
export function createRoot(parent: HTMLElement, name: string): HTMLElement {
	const root = div(`tv-scene-root tv-${name}`);
	parent.append(root);
	return root;
}

function createCanvas(parent: HTMLElement): HTMLCanvasElement {
	const canvas = document.createElement("canvas");
	canvas.className = "tv-scene-canvas";
	parent.append(canvas);
	return canvas;
}

/** The J floor wordmark on the front plane; its wrapper drifts a few vh over minutes to spare the panel (see scenes.css). */
export function createLogo(): HTMLElement {
	const drift = div("tv-scene-logo-drift");
	drift.append(div("tv-scene-logo"));
	return drift;
}

/** Adds a canvas to `parent` and paints it every frame; the handle stops the loop. */
export function paintOn(
	parent: HTMLElement,
	periodMs: number,
	draw: Draw,
	context: SceneContext
): SceneHandle {
	const stop = startPainter({
		canvas: createCanvas(parent),
		periodMs,
		draw,
		isVisible: context.isVisible,
	});
	return { stop };
}
