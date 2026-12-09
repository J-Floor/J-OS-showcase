import { render } from "@solidjs/testing-library";
import { err, ok } from "neverthrow";
import { batch, createSignal, Show } from "solid-js";
import { afterEach, vi } from "vitest";

import {
	type CommitProps,
	createCommitDraft,
	NOT_A_VALUE,
} from "./commitDraft.ts";

type TextDraft = ReturnType<typeof createCommitDraft<string, string>>;

/** A text draft's value: blank is null, "bad" is not a value. */
function textValue(draft: string): string | null | typeof NOT_A_VALUE {
	const text = draft.trim();
	if (text === "") return null;
	return text === "bad" ? NOT_A_VALUE : text;
}

/** A text draft: blank commits null, "bad" is not a value. The signals do not
 *  dedupe, so a test can re-notify an equal value on purpose. */
function harness(
	initial: string | null,
	props: CommitProps<string>,
	keyed?: { key: string; equals?: false }
) {
	const [value, setValue] = createSignal<string | null>(initial, {
		equals: false,
	});
	const [key, setKey] = createSignal<unknown>(
		keyed?.key,
		keyed?.equals === false ? { equals: false } : undefined
	);
	const [mounted, setMounted] = createSignal(true);
	const mount: { api?: TextDraft } = {};
	render(() => (
		<Show when={mounted()}>
			{(() => {
				mount.api = createCommitDraft<string, string>({
					committed: value,
					toDraft: (committed) => committed ?? "",
					fromDraft: textValue,
					props,
					...(keyed !== undefined && { resetKey: key }),
				});
				return null;
			})()}
		</Show>
	));
	function api(): TextDraft {
		if (mount.api === undefined) throw new Error("not mounted");
		return mount.api;
	}
	return {
		api,
		setValue,
		setKey,
		unmount: () => {
			setMounted(false);
		},
	};
}

function settle(): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
}

/** Sets what `document.visibilityState` reads as, for one test. */
function setVisibility(state: DocumentVisibilityState): void {
	Object.defineProperty(document, "visibilityState", {
		configurable: true,
		value: state,
	});
}

afterEach(() => {
	Reflect.deleteProperty(document, "visibilityState");
});

test("an edit commits once, trimmed", () => {
	const onCommit = vi.fn();
	const { api } = harness("a", { onCommit });
	api().edit("  b ");
	api().commit();
	api().commit();
	expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", undefined);
});

test("an unchanged value commits nothing", () => {
	const onCommit = vi.fn();
	const { api } = harness("a", { onCommit });
	api().edit(" a ");
	api().commit();
	expect(onCommit).not.toHaveBeenCalled();
});

test("a blank optional field commits null", () => {
	const onCommit = vi.fn();
	const { api } = harness("a", { onCommit });
	api().edit("   ");
	api().commit();
	expect(onCommit).toHaveBeenCalledExactlyOnceWith(null, undefined);
});

test("a blank required field commits nothing, reverts, and says Required", () => {
	const onCommit = vi.fn();
	const { api } = harness("a", { required: true, onCommit });
	api().edit("");
	api().commit();
	expect(onCommit).not.toHaveBeenCalled();
	expect(api().shown()).toBe("a");
	expect(api().problem()).toBe("required");
	api().edit("x");
	expect(api().problem()).toBeNull();
});

test("a draft that is not a value reverts and is invalid", () => {
	const onCommit = vi.fn();
	const { api } = harness("a", { onCommit });
	api().edit("bad");
	api().commit();
	expect(onCommit).not.toHaveBeenCalled();
	expect(api().shown()).toBe("a");
	expect(api().problem()).toBe("invalid");
});

test("the committed value shows until the prop changes", async () => {
	const { api, setValue } = harness("a", { onCommit: vi.fn() });
	api().edit("b");
	api().commit();
	expect(api().shown()).toBe("b");
	setValue("b");
	expect(api().shown()).toBe("b");
	setValue("c");
	await settle();
	expect(api().shown()).toBe("c");
});

test("a refused save reverts to the prop", async () => {
	const { api } = harness("a", {
		onCommit: () => Promise.resolve(err({ message: "No." })),
	});
	api().edit("b");
	api().commit();
	expect(api().shown()).toBe("b");
	await settle();
	expect(api().shown()).toBe("a");
});

test("an accepted save shows the prop, even when it is normalised", async () => {
	const { api, setValue } = harness("a", {
		onCommit: () => {
			setValue("B");
			return Promise.resolve(ok(null));
		},
	});
	api().edit("b");
	api().commit();
	await settle();
	expect(api().shown()).toBe("B");
});

test("re-committing the old value during a save is not swallowed", () => {
	const onCommit = vi.fn();
	const { api } = harness("a", { onCommit });
	api().edit("b");
	api().commit();
	api().edit("a");
	api().commit();
	expect(onCommit.mock.calls).toEqual([
		["b", undefined],
		["a", undefined],
	]);
});

test("a remote change is taken while clean and kept out while dirty", () => {
	const { api, setValue } = harness("a", { onCommit: vi.fn() });
	setValue("r1");
	expect(api().shown()).toBe("r1");
	api().edit("typing");
	setValue("r2");
	expect(api().shown()).toBe("typing");
});

test("Escape-style revert drops the draft without a commit", () => {
	const onCommit = vi.fn();
	const { api } = harness("a", { onCommit });
	api().edit("b");
	api().revert();
	expect(api().shown()).toBe("a");
	expect(api().isDirty()).toBe(false);
	expect(onCommit).not.toHaveBeenCalled();
});

test("a dirty draft is committed on unmount", () => {
	const onCommit = vi.fn();
	const { api, unmount } = harness("a", { onCommit });
	api().edit("b");
	unmount();
	expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", undefined);
});

test("a resetKey change commits the dirty draft with the old key, then shows the new value", async () => {
	const onCommit = vi.fn();
	const { api, setValue, setKey } = harness("a", { onCommit }, { key: "A" });
	api().edit("typed for A");
	setKey("B");
	await settle();
	expect(onCommit).toHaveBeenCalledExactlyOnceWith("typed for A", "A");
	expect(api().isDirty()).toBe(false);
	setValue("from B");
	await settle();
	expect(api().shown()).toBe("from B");
});

test("a dirty draft commits on unmount with the key it began on", async () => {
	const onCommit = vi.fn();
	const { api, unmount, setKey } = harness("a", { onCommit }, { key: "A" });
	api().edit("typed for A");
	setKey("B");
	await settle();
	api().edit("typed for B");
	unmount();
	expect(onCommit.mock.calls).toEqual([
		["typed for A", "A"],
		["typed for B", "B"],
	]);
});

test("a declined commit (a synchronous Err) reverts", async () => {
	const { api } = harness("a", { onCommit: () => err({ message: "" }) });
	api().edit("b");
	api().commit();
	await settle();
	expect(api().shown()).toBe("a");
});

test("commitValue sends a discrete value at once", () => {
	const onCommit = vi.fn();
	const { api } = harness("a", { onCommit });
	api().commitValue(null);
	expect(onCommit).toHaveBeenCalledExactlyOnceWith(null, undefined);
});

test("an equal re-notify of the key while dirty keeps the draft and commits nothing", () => {
	const onCommit = vi.fn();
	const { api, setKey } = harness(
		"a",
		{ onCommit },
		{
			key: "A",
			equals: false,
		}
	);
	api().edit("typed");
	setKey("A");
	expect(onCommit).not.toHaveBeenCalled();
	expect(api().isDirty()).toBe(true);
	expect(api().shown()).toBe("typed");
});

test("an equal re-notify of the value during a save keeps the pending value", () => {
	const { api, setValue } = harness("a", {
		onCommit: () => Promise.withResolvers<never>().promise,
	});
	api().edit("b");
	api().commit();
	setValue("a");
	expect(api().shown()).toBe("b");
});

test("a rejected save reverts and leaves no unhandled rejection", async () => {
	const { api } = harness("a", {
		onCommit: () => Promise.reject(new Error("network")),
	});
	api().edit("b");
	api().commit();
	expect(api().shown()).toBe("b");
	await settle();
	expect(api().shown()).toBe("a");
});

test("a key change compares the draft with the value its edit began on", async () => {
	const onCommit = vi.fn();
	const { api, setValue, setKey } = harness(
		"5",
		{ onCommit },
		{
			key: "A",
			equals: false,
		}
	);
	api().edit("7");
	batch(() => {
		setKey("B");
		setValue("7");
	});
	await settle();
	expect(onCommit).toHaveBeenCalledExactlyOnceWith("7", "A");
});

test("a dirty draft commits when the page is hidden", () => {
	const onCommit = vi.fn();
	const { api } = harness("a", { onCommit });
	api().edit("b");
	setVisibility("hidden");
	document.dispatchEvent(new Event("visibilitychange"));
	expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", undefined);
});

test("a visibility change to visible commits nothing", () => {
	const onCommit = vi.fn();
	const { api } = harness("a", { onCommit });
	api().edit("b");
	setVisibility("visible");
	document.dispatchEvent(new Event("visibilitychange"));
	expect(onCommit).not.toHaveBeenCalled();
});

test("a dirty draft commits on pagehide", () => {
	const onCommit = vi.fn();
	const { api } = harness("a", { onCommit });
	api().edit("b");
	window.dispatchEvent(new Event("pagehide"));
	expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", undefined);
});

test("a clean field commits nothing on hide or pagehide", () => {
	const onCommit = vi.fn();
	harness("a", { onCommit });
	setVisibility("hidden");
	document.dispatchEvent(new Event("visibilitychange"));
	window.dispatchEvent(new Event("pagehide"));
	expect(onCommit).not.toHaveBeenCalled();
});

test("after unmount, the page-leave listeners are removed", () => {
	const add = vi.spyOn(document, "addEventListener");
	const remove = vi.spyOn(document, "removeEventListener");
	const { unmount } = harness("a", { onCommit: vi.fn() });
	const added = add.mock.calls.filter(
		([type]) => type === "visibilitychange"
	);
	unmount();
	expect(added).toHaveLength(1);
	const [, handler] = added[0] ?? [];
	expect(remove).toHaveBeenCalledWith("visibilitychange", handler);
	add.mockRestore();
	remove.mockRestore();
});

test("after unmount, a hide or pagehide commits nothing more", () => {
	const onCommit = vi.fn();
	const { api, unmount } = harness("a", { onCommit });
	api().edit("b");
	unmount();
	expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", undefined);
	setVisibility("hidden");
	document.dispatchEvent(new Event("visibilitychange"));
	window.dispatchEvent(new Event("pagehide"));
	expect(onCommit).toHaveBeenCalledTimes(1);
});

/** Dispatches a cancelable `beforeunload` and reports whether it was prevented. */
function leaveIsPrevented(): boolean {
	const event = new Event("beforeunload", { cancelable: true });
	window.dispatchEvent(event);
	return event.defaultPrevented;
}

test("a beforeunload while a field is dirty asks the browser's unsaved-changes question", () => {
	const { api } = harness("a", { onCommit: vi.fn() });
	api().edit("b");
	expect(leaveIsPrevented()).toBe(true);
});

test("a beforeunload while every field is clean is not prevented", () => {
	harness("a", { onCommit: vi.fn() });
	expect(leaveIsPrevented()).toBe(false);
});

test("a beforeunload after a commit is not prevented", () => {
	const { api } = harness("a", { onCommit: vi.fn() });
	api().edit("b");
	api().commit();
	expect(leaveIsPrevented()).toBe(false);
});

test("a beforeunload after an unmount is not prevented", () => {
	const { api, unmount } = harness("a", { onCommit: vi.fn() });
	api().edit("b");
	unmount();
	expect(leaveIsPrevented()).toBe(false);
});

test("a beforeunload after a revert is not prevented", () => {
	const { api } = harness("a", { onCommit: vi.fn() });
	api().edit("b");
	api().revert();
	expect(leaveIsPrevented()).toBe(false);
});

test("two dirty fields, one cleaned: a beforeunload is still prevented", () => {
	const first = harness("a", { onCommit: vi.fn() });
	const second = harness("x", { onCommit: vi.fn() });
	first.api().edit("b");
	second.api().edit("y");
	second.api().revert();
	expect(leaveIsPrevented()).toBe(true);
	first.api().revert();
	expect(leaveIsPrevented()).toBe(false);
});
