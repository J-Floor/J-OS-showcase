// @vitest-environment happy-dom
import { cleanup, render, waitFor } from "@solidjs/testing-library";
import { type Accessor, createSignal, Show } from "solid-js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { followEntry } from "./entryScroll.ts";

const scrollIntoView = vi.fn();

beforeEach(() => {
	Object.defineProperty(Element.prototype, "scrollIntoView", {
		value: scrollIntoView,
		configurable: true,
		writable: true,
	});
});

afterEach(() => {
	cleanup();
	scrollIntoView.mockClear();
});

/** A panel whose selected row appears when `shown` says so. */
function Panel(props: {
	entry: Accessor<string | undefined>;
	shown: Accessor<boolean>;
}) {
	let panel: HTMLDivElement | undefined;
	followEntry(
		() => panel,
		// tsgolint-disable-next-line solid-reactivity -- followEntry reads the accessor inside its own createEffect, so it is tracked
		() => props.entry()
	);
	return (
		<div ref={panel}>
			<Show when={props.shown()}>
				<div aria-current="true" />
			</Show>
		</div>
	);
}

test("scrolls the selected row at once when it is already rendered", () => {
	const [entry] = createSignal<string | undefined>("row1");
	const [shown] = createSignal(true);
	render(() => <Panel entry={entry} shown={shown} />);
	expect(scrollIntoView).toHaveBeenCalledTimes(1);
	expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" });
});

test("waits for the row to arrive, then scrolls it once", async () => {
	const [entry] = createSignal<string | undefined>("row1");
	const [shown, setShown] = createSignal(false);
	render(() => <Panel entry={entry} shown={shown} />);
	expect(scrollIntoView).not.toHaveBeenCalled();
	setShown(true);
	await waitFor(() => {
		expect(scrollIntoView).toHaveBeenCalledTimes(1);
	});
});

test("stops watching when the entry leaves the URL", async () => {
	const [entry, setEntry] = createSignal<string | undefined>("row1");
	const [shown, setShown] = createSignal(false);
	render(() => <Panel entry={entry} shown={shown} />);
	setEntry(undefined);
	setShown(true);
	// Let the observer's callback have a turn: it must not scroll.
	await new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
	expect(scrollIntoView).not.toHaveBeenCalled();
});
