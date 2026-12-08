// @vitest-environment happy-dom
import { createRoot, createSignal } from "solid-js";
import { expect, test } from "vitest";

import { createLocalForm } from "./createLocalForm.ts";

// The form is built inside a root, and the signals are written outside it:
// a write inside a root's body is batched until the body returns.

test("a field starts at its initial value and takes a set", () => {
	const title = createRoot(() => createLocalForm(() => true).field(() => ""));
	expect(title.value()).toBe("");
	title.set("Draft");
	expect(title.value()).toBe("Draft");
});

test("every field starts over when the sheet opens", () => {
	const [key, setKey] = createSignal<true | undefined>(undefined);
	const { title, dueDate } = createRoot(() => {
		const form = createLocalForm(key);
		return {
			title: form.field(() => ""),
			dueDate: form.field<number | null>(() => null),
		};
	});
	setKey(true);
	title.set("Typed");
	dueDate.set(42);
	setKey(undefined);
	expect(title.value()).toBe("Typed");
	setKey(true);
	expect(title.value()).toBe("");
	expect(dueDate.value()).toBeNull();
});

test("a close does not reset the form, so the sheet keeps its text while it fades out", () => {
	const [key, setKey] = createSignal<true | undefined>(undefined);
	const title = createRoot(() => createLocalForm(key).field(() => ""));
	setKey(true);
	title.set("Kept");
	setKey(undefined);
	expect(title.value()).toBe("Kept");
});

test("a reset reads the initial value at the moment of the reset", () => {
	const [key, setKey] = createSignal<true | undefined>(undefined);
	const [initialStatus, setInitialStatus] = createSignal("backlog");
	const status = createRoot(() => createLocalForm(key).field(initialStatus));
	setKey(true);
	expect(status.value()).toBe("backlog");
	setKey(undefined);
	setInitialStatus("doing");
	setKey(true);
	expect(status.value()).toBe("doing");
});

test("a change of the key while open starts the form over (a scanned tag)", () => {
	const [key, setKey] = createSignal<string | undefined>("A-1");
	const [tag, setTag] = createSignal("A-1");
	const assetTag = createRoot(() => createLocalForm(key).field(tag));
	assetTag.set("typed");
	setTag("B-2");
	setKey("B-2");
	expect(assetTag.value()).toBe("B-2");
});

test("a sheet that stays open keeps the text typed since it opened", () => {
	const [key, setKey] = createSignal<true | undefined>(undefined);
	const title = createRoot(() => createLocalForm(key).field(() => ""));
	setKey(true);
	title.set("First");
	title.set("Second");
	expect(title.value()).toBe("Second");
});
