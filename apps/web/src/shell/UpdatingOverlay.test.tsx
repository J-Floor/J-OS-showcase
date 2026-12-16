// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { APP_ROOT_ID } from "../lib/constants.ts";
import { startReloadOnUpdate, setUpdatingForTest } from "../lib/pwaUpdates.ts";
import {
	precacheProgressMessage,
	type UpdateProgress,
} from "../lib/updateProgress.ts";

import { UpdatingOverlay } from "./UpdatingOverlay.tsx";

function renderOverlay() {
	const channel = new EventTarget();
	const { onLogoComplete } = startReloadOnUpdate({
		doc: Object.assign(new EventTarget(), {
			visibilityState: "visible" as const,
		}),
		container: Object.assign(new EventTarget(), { controller: {} }),
		channel,
		reload: vi.fn(),
	});
	render(() => <UpdatingOverlay onLogoComplete={onLogoComplete} />);
	return (progress: UpdateProgress): void => {
		channel.dispatchEvent(
			new MessageEvent("message", {
				data: precacheProgressMessage(progress),
			})
		);
	};
}

let appRoot: HTMLDivElement;

beforeEach(() => {
	vi.useFakeTimers();
	setUpdatingForTest(false);

	appRoot = document.createElement("div");
	appRoot.id = APP_ROOT_ID;
	document.body.append(appRoot);
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
	appRoot.remove();
});

test("hidden while no update is installing", () => {
	renderOverlay();
	expect(screen.queryByText("Updating the app…")).not.toBeInTheDocument();
});

test("shown while an update installs, as a status", () => {
	renderOverlay();
	setUpdatingForTest(true);
	expect(screen.getByRole("status")).toHaveTextContent("Updating the app…");
});

test("hides again when the update flag clears", () => {
	renderOverlay();
	setUpdatingForTest(true);
	screen.getByText("Updating the app…");
	setUpdatingForTest(false);
	expect(screen.queryByText("Updating the app…")).not.toBeInTheDocument();
});

test("a missing app root does not throw", () => {
	appRoot.remove();
	renderOverlay();
	setUpdatingForTest(true);
	expect(screen.getByRole("status")).toBeInTheDocument();
});

test("the app root is inert while the overlay shows", () => {
	renderOverlay();
	expect(appRoot).not.toHaveAttribute("inert");
	setUpdatingForTest(true);
	screen.getByText("Updating the app…");
	expect(appRoot).toHaveAttribute("inert");
	setUpdatingForTest(false);
	expect(appRoot).not.toHaveAttribute("inert");
});

test("the same logo reports indeterminate progress until the first message", () => {
	const report = renderOverlay();
	setUpdatingForTest(true);
	screen.getByRole("status", { name: "Updating the app" });
	const bar = screen.getByRole("progressbar", { name: "Download progress" });
	expect(bar).not.toHaveAttribute("aria-valuenow");
	const edge = bar.querySelector("svg > rect");
	expect(edge).toHaveAttribute("y", "286");
	report({ done: 3, total: 12 });
	vi.advanceTimersByTime(200);
	expect(edge).toHaveAttribute("y", "214.5");
	expect(screen.getByRole("progressbar")).toBe(bar);
});

test("shows done of total as a progress bar", () => {
	const report = renderOverlay();
	setUpdatingForTest(true);
	report({ done: 3, total: 12 });
	const bar = screen.getByRole("progressbar");
	expect(bar).toHaveAttribute("aria-valuenow", "3");
	expect(bar).toHaveAttribute("aria-valuemax", "12");
	expect(screen.getByText("Updating · 25%")).toBeInTheDocument();
});

test("says Restarting when every file is in", () => {
	const report = renderOverlay();
	setUpdatingForTest(true);
	report({ done: 12, total: 12 });
	vi.advanceTimersByTime(800);
	expect(screen.getByText("Restarting…")).toBeInTheDocument();
	expect(screen.queryByText("Updating the app…")).not.toBeInTheDocument();
});

test("says Restarting when there was nothing to download", () => {
	const report = renderOverlay();
	setUpdatingForTest(true);
	report({ done: 0, total: 0 });
	vi.advanceTimersByTime(800);
	expect(screen.getByText("Restarting…")).toBeInTheDocument();
});

test("an open bar follows each new report, then says Restarting", () => {
	const report = renderOverlay();
	setUpdatingForTest(true);
	report({ done: 3, total: 12 });
	const bar = screen.getByRole("progressbar");
	report({ done: 7, total: 12 });
	expect(bar).toHaveAttribute("aria-valuenow", "7");
	expect(screen.getByRole("progressbar")).toBe(bar);
	report({ done: 12, total: 12 });
	expect(bar).toHaveAttribute("aria-valuenow", "12");
	expect(screen.getByText("Updating · 100%")).toBeInTheDocument();
	vi.advanceTimersByTime(800);
	expect(bar.querySelector("svg > rect")).toHaveAttribute("y", "0");
	expect(screen.getByText("Restarting…")).toBeInTheDocument();
});

test.each([29, 57])("keeps an exact %i percent in the caption", (done) => {
	const report = renderOverlay();
	setUpdatingForTest(true);
	report({ done, total: 100 });
	expect(screen.getByText(`Updating · ${done}%`)).toBeInTheDocument();
});
