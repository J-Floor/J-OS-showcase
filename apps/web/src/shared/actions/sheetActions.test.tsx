// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, expect, test } from "vitest";

import { bindKeysOf } from "./sheetActions.tsx";
import type { ActionDescriptor, PageTarget } from "./shortcuts.ts";

// apps/web does not run vitest in `globals` mode, so `@solidjs/testing-library`
// never auto-cleans up. Unmount each test's `<Probe/>` here, or its "D" key
// stays registered for the next test. Same harness as createActionKeys.test.tsx.
afterEach(cleanup);

function newThing(ran: string[]): ActionDescriptor<PageTarget> {
	return {
		id: "new-thing",
		label: "New thing",
		icon: "add",
		hotkey: "D",
		can: () => true,
		run: () => {
			ran.push("run");
		},
	};
}

test("a page's own action bound with bindKeysOf runs on its key", () => {
	const ran: string[] = [];
	function Probe() {
		bindKeysOf([newThing(ran)]).toPage("tasks");
		return <div />;
	}
	render(() => <Probe />);
	fireEvent.keyDown(document, { key: "d" });
	expect(ran).toEqual(["run"]);
});

test("onlyWhile(() => false) keeps the page's action key dead", () => {
	const ran: string[] = [];
	function Probe() {
		bindKeysOf([newThing(ran)])
			.toPage("tasks")
			.onlyWhile(() => false);
		return <div />;
	}
	render(() => <Probe />);
	fireEvent.keyDown(document, { key: "d" });
	expect(ran).toEqual([]);
});

test("onlyWhile(live) follows a signal that flips after mount", () => {
	const ran: string[] = [];
	const [live, setLive] = createSignal(false);
	function Probe() {
		bindKeysOf([newThing(ran)])
			.toPage("tasks")
			.onlyWhile(live);
		return <div />;
	}
	render(() => <Probe />);
	fireEvent.keyDown(document, { key: "d" });
	expect(ran).toEqual([]);
	setLive(true);
	fireEvent.keyDown(document, { key: "d" });
	expect(ran).toEqual(["run"]);
});
