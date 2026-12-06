// @vitest-environment happy-dom
import { Sheet, useOverlayCovered } from "@j-os/design-system";
import { waitFor } from "@solidjs/testing-library";
import { createComponent, createRoot } from "solid-js";
import { render } from "solid-js/web";
import { afterEach, describe, expect, it, vi } from "vitest";

const { toasterCreate } = vi.hoisted(() => ({ toasterCreate: vi.fn() }));
vi.mock("../../../shared/toaster.ts", () => ({
	toaster: { create: toasterCreate },
}));

import type { TaskBatchActions } from "../data/tasksData.tsx";

import {
	createBulkDelete,
	createMarqueeSelection,
} from "./kanbanInteraction.ts";

function press(
	key: string,
	target: EventTarget = document.body
): KeyboardEvent {
	const event = new KeyboardEvent("keydown", {
		key,
		bubbles: true,
		cancelable: true,
	});
	target.dispatchEvent(event);
	return event;
}

let dispose: (() => void) | undefined;

function setup(
	selected: string[],
	removeAll = vi.fn().mockResolvedValue({ isErr: () => false })
) {
	return createRoot((done) => {
		dispose = done;
		const selection = createMarqueeSelection();
		selection.setSelected(new Set(selected));
		const bulk = createBulkDelete({
			selection,
			batch: { removeAll } as unknown as TaskBatchActions,
		});
		return { bulk, selection };
	});
}

describe("createBulkDelete", () => {
	afterEach(() => {
		dispose?.();
		dispose = undefined;
		document.body.innerHTML = "";
	});

	it.each(["Backspace", "Delete"])(
		"%s with cards selected asks to confirm",
		(key) => {
			const { bulk } = setup(["a"]);
			const event = press(key);
			expect(bulk.confirmOpen()).toBe(true);
			expect(event.defaultPrevented).toBe(true);
		}
	);

	it("does nothing with no card selected", () => {
		const { bulk } = setup([]);
		const event = press("Backspace");
		expect(bulk.confirmOpen()).toBe(false);
		expect(event.defaultPrevented).toBe(false);
	});

	it("leaves Backspace to a focused text field", () => {
		const { bulk } = setup(["a"]);
		const input = document.createElement("input");
		document.body.append(input);
		input.focus();
		const event = press("Backspace", input);
		expect(bulk.confirmOpen()).toBe(false);
		expect(event.defaultPrevented).toBe(false);
	});

	it("does nothing while a sheet is open over the board", async () => {
		const { bulk } = setup(["a"]);
		const host = document.createElement("div");
		document.body.append(host);
		let isCovered: (() => boolean) | undefined;
		const unmount = render(() => {
			isCovered = useOverlayCovered();
			return createComponent(Sheet.Root, {
				open: true,
				onOpenChange: () => {},
				children: [],
			});
		}, host);
		await waitFor(() => {
			expect(isCovered?.()).toBe(true);
		});
		const event = press("Delete");
		expect(bulk.confirmOpen()).toBe(false);
		expect(event.defaultPrevented).toBe(false);
		unmount();
	});

	it("stops listening with its owner", () => {
		const { bulk } = setup(["a"]);
		dispose?.();
		dispose = undefined;
		press("Backspace");
		expect(bulk.confirmOpen()).toBe(false);
	});
});

describe("deleteSelected", () => {
	afterEach(() => {
		dispose?.();
		dispose = undefined;
		toasterCreate.mockReset();
	});

	it("removes every selected card in one batch call and clears the selection", () => {
		const removeAll = vi.fn().mockResolvedValue({ isErr: () => false });
		const { bulk, selection } = setup(["t1", "t2"], removeAll);

		bulk.deleteSelected();

		expect(removeAll).toHaveBeenCalledExactlyOnceWith(["t1", "t2"]);
		expect(selection.selected().size).toBe(0);
	});

	it("shows the failure as an error toast when the batch is refused", async () => {
		const removeAll = vi.fn().mockResolvedValue({
			isErr: () => true,
			error: { message: "No." },
		});
		const { bulk } = setup(["t1", "t2"], removeAll);

		bulk.deleteSelected();
		await vi.waitFor(() => {
			expect(toasterCreate).toHaveBeenCalledExactlyOnceWith({
				type: "error",
				title: "No.",
			});
		});
	});
});
