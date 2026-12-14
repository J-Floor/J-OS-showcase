import { expect, it, vi } from "vitest";

import { createSceneLayer } from "./layer.ts";
import type { Scene } from "./scene.ts";

function fakeScene(name: string) {
	const stop = vi.fn();
	const mount = vi.fn<Scene["mount"]>((parent) => {
		const marker = document.createElement("i");
		marker.className = `marker-${name}`;
		parent.append(marker);
		return { stop };
	});
	const scene: Scene = { name, mount };
	return { scene, mount, stop };
}

function setup(start = 0) {
	const first = fakeScene("a");
	const second = fakeScene("b");
	const third = fakeScene("c");
	const store = { get: vi.fn(() => start), set: vi.fn() };
	const running = { value: true };
	const layer = createSceneLayer({
		set: "party",
		scenes: [first.scene, second.scene, third.scene],
		store,
		isRunning: () => running.value,
	});
	return { first, second, third, store, running, layer };
}

it("starts hidden with nothing mounted, and the logo is the last child", () => {
	const { layer, first, store } = setup();
	expect(layer.element.hidden).toBe(true);
	expect(layer.isActive()).toBe(false);
	expect(layer.element.className).toContain("tv-scene-party");
	expect(first.mount).not.toHaveBeenCalled();
	expect(store.get).toHaveBeenCalledWith(3);
	expect(layer.element.lastElementChild?.className).toBe(
		"tv-scene-logo-drift"
	);
});

it("mounts the remembered layout when activated and unmounts when deactivated", () => {
	const { layer, second, first } = setup(1);
	layer.setActive(true);
	expect(layer.element.hidden).toBe(false);
	expect(second.mount).toHaveBeenCalledTimes(1);
	expect(first.mount).not.toHaveBeenCalled();
	expect(layer.element.querySelector(".marker-b")).not.toBeNull();
	layer.setActive(false);
	expect(second.stop).toHaveBeenCalledTimes(1);
	expect(layer.element.hidden).toBe(true);
	expect(layer.element.querySelector(".marker-b")).toBeNull();
});

it("steps through the layouts, wrapping both ways, and remembers each", () => {
	const { layer, first, second, third, store } = setup(0);
	layer.setActive(true);
	layer.step(1);
	expect(first.stop).toHaveBeenCalledTimes(1);
	expect(second.mount).toHaveBeenCalledTimes(1);
	expect(layer.element.querySelector(".marker-b")).not.toBeNull();
	expect(store.set).toHaveBeenLastCalledWith(1);
	layer.step(1);
	layer.step(1);
	expect(layer.element.querySelector(".marker-a")).not.toBeNull();
	expect(store.set).toHaveBeenLastCalledWith(0);
	layer.step(-1);
	expect(layer.element.querySelector(".marker-c")).not.toBeNull();
	expect(store.set).toHaveBeenLastCalledWith(2);
	expect(third.mount).toHaveBeenCalledTimes(2);
});

it("keeps one scene mounted at a time", () => {
	const { layer } = setup(0);
	layer.setActive(true);
	layer.step(1);
	layer.step(1);
	expect(layer.element.querySelectorAll("i")).toHaveLength(1);
});

it("remembers a step taken while hidden without mounting", () => {
	const { layer, second, store } = setup(0);
	layer.step(1);
	expect(store.set).toHaveBeenLastCalledWith(1);
	expect(second.mount).not.toHaveBeenCalled();
	layer.setActive(true);
	expect(second.mount).toHaveBeenCalledTimes(1);
});

it("tells scenes they are visible only while shown and running", () => {
	const { layer, first, running } = setup(0);
	layer.setActive(true);
	const context = first.mount.mock.calls[0]?.[1];
	expect(context?.isVisible()).toBe(true);
	running.value = false;
	expect(context?.isVisible()).toBe(false);
	running.value = true;
	layer.setActive(false);
	expect(context?.isVisible()).toBe(false);
});

it("stop unmounts and hides", () => {
	const { layer, first } = setup(0);
	layer.setActive(true);
	layer.stop();
	expect(first.stop).toHaveBeenCalledTimes(1);
	expect(layer.element.hidden).toBe(true);
});

it("setActive(true) while active keeps the mounted scene", () => {
	const { layer, first } = setup(0);
	layer.setActive(true);
	layer.setActive(true);
	expect(first.mount).toHaveBeenCalledTimes(1);
	expect(first.stop).not.toHaveBeenCalled();
});

it("setActive(false) while hidden does not stop anything twice", () => {
	const { layer, first } = setup(0);
	layer.setActive(true);
	layer.setActive(false);
	layer.setActive(false);
	expect(first.stop).toHaveBeenCalledTimes(1);
});

it("mounts again when activated after stop", () => {
	const { layer, first } = setup(0);
	layer.setActive(true);
	layer.stop();
	layer.setActive(true);
	expect(first.mount).toHaveBeenCalledTimes(2);
	expect(layer.isActive()).toBe(true);
});
