import { createRoot, createSignal } from "solid-js";
import { afterEach, expect, test, vi } from "vitest";

import { createListWindow, type ListWindow } from "./listWindow.ts";

type Item = { index: number; id: string };

function itemsOf(ids: string[]): Item[] {
	return ids.map((id, index) => ({ index, id }));
}

/** A 400px scroll box the window measures, with its ResizeObserver stubbed:
 *  jsdom lays nothing out. */
function measuredHost(): HTMLDivElement {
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
	return host;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

test("a same-count reorder re-keys the window by item id, not by index", () => {
	const host = measuredHost();

	const [items, setItems] = createSignal(itemsOf(["a", "b", "c"]));
	let list: ListWindow<Item> | undefined;
	let dispose: (() => void) | undefined;
	createRoot((root) => {
		dispose = root;
		list = createListWindow(items, (item) => item.id, 49);
		list.scrollRef(host);
	});
	function keys(): (number | string | bigint)[] {
		return (list?.virtualizer.getVirtualItems() ?? []).map(
			(virtual) => virtual.key
		);
	}

	expect(keys()).toEqual(["a", "b", "c"]);
	setItems(itemsOf(["c", "b", "a"]));
	expect(keys()).toEqual(["c", "b", "a"]);
	dispose?.();
	host.remove();
});

test("scrollToIndex moves the virtualiser while windowed", () => {
	const host = measuredHost();

	const items = itemsOf(["a", "b", "c"]);
	let list: ListWindow<Item> | undefined;
	let dispose: (() => void) | undefined;
	createRoot((root) => {
		dispose = root;
		list = createListWindow(
			() => items,
			(item) => item.id,
			49
		);
		list.scrollRef(host);
	});
	const spy = vi.spyOn(list!.virtualizer, "scrollToIndex");
	list!.scrollToIndex(2);
	expect(spy).toHaveBeenCalledWith(2, { align: "center", behavior: "auto" });
	dispose?.();
	host.remove();
});

test("scrollToIndex scrolls the rendered row into view when not windowed", () => {
	const host = document.createElement("div"); // no overflow: not windowed
	const row = document.createElement("div");
	row.dataset.index = "1";
	host.append(row);
	document.body.append(host);
	const scrollIntoView = vi.fn();
	row.scrollIntoView = scrollIntoView;

	const items = itemsOf(["a", "b", "c"]);
	let list: ListWindow<Item> | undefined;
	let dispose: (() => void) | undefined;
	createRoot((root) => {
		dispose = root;
		list = createListWindow(
			() => items,
			(item) => item.id,
			49
		);
		list.scrollRef(host);
		list.listRef(host);
	});
	list!.scrollToIndex(1);
	expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
	dispose?.();
	host.remove();
});
