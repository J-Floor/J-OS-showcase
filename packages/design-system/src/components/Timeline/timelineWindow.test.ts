import { createRoot, createSignal } from "solid-js";
import { afterEach, expect, test, vi } from "vitest";

import { createTimelineWindow } from "./timelineWindow.ts";

type Item = { index: number; id: string };

function itemsOf(ids: string[]): Item[] {
	return ids.map((id, index) => ({ index, id }));
}

afterEach(() => {
	vi.unstubAllGlobals();
});

test("a same-count reorder re-keys the window by item id, not by index", () => {
	// jsdom lays nothing out: stub the scroll box's size so the window measures.
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe(): void {}
			unobserve(): void {}
			disconnect(): void {}
		}
	);
	const host = document.createElement("div");
	document.body.append(host);
	host.style.setProperty("overflow-y", "auto");
	Object.defineProperty(host, "clientHeight", { value: 400 });
	host.getBoundingClientRect = () =>
		({
			top: 0,
			left: 0,
			right: 400,
			bottom: 400,
			width: 400,
			height: 400,
		}) as DOMRect;

	const [items, setItems] = createSignal(itemsOf(["a", "b", "c"]));
	let timeline: ReturnType<typeof createTimelineWindow<Item>> | undefined;
	let dispose: (() => void) | undefined;
	createRoot((root) => {
		dispose = root;
		timeline = createTimelineWindow(items, (item) => item.id);
		timeline.scrollRef(host);
	});
	function keys(): (number | string | bigint)[] {
		return (timeline?.virtualizer.getVirtualItems() ?? []).map(
			(virtual) => virtual.key
		);
	}

	expect(keys()).toEqual(["a", "b", "c"]);
	setItems(itemsOf(["c", "b", "a"]));
	expect(keys()).toEqual(["c", "b", "a"]);
	dispose?.();
	host.remove();
});
