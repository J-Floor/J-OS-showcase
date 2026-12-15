// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	query: { data: (): string | undefined => undefined },
	checkForUpdateNow: vi.fn<() => Promise<boolean>>(),
	isUpdating: false,
	reload: vi.fn(),
	calls: [] as string[],
}));

vi.mock("../shared/data/useQuery.ts", () => ({
	useQuery: () => mocks.query,
}));
vi.mock("../lib/buildId.ts", () => ({
	BUILD_ID: "2026-12-01T00:00Z.abcdef1",
}));
vi.mock("../lib/pwaUpdates.ts", () => ({
	checkForUpdateNow: mocks.checkForUpdateNow,
	isUpdating: () => mocks.isUpdating,
}));

import { deferred } from "../../test-stubs/deferred.ts";
import { APP_NAME } from "../lib/constants.ts";

import { UpdateGate } from "./UpdateGate.tsx";

const CHILD_TEXT = "app content";
const OLD_MIN_BUILD = "2026-11-01T00:00Z";
const NEW_MIN_BUILD = "2026-12-02T00:00Z";

const [minBuild, setMinBuild] = createSignal<string | undefined>(undefined);

function renderGate() {
	return render(() => (
		<UpdateGate>
			<p>{CHILD_TEXT}</p>
		</UpdateGate>
	));
}

const originalLocation = Object.getOwnPropertyDescriptor(window, "location");

/** A promise the test settles by hand. */
beforeEach(() => {
	mocks.query.data = minBuild;
	mocks.isUpdating = false;
	setMinBuild(undefined);
	mocks.calls.length = 0;
	mocks.checkForUpdateNow.mockImplementation(() => {
		mocks.calls.push("check");
		return Promise.resolve(false);
	});
	mocks.reload.mockImplementation(() => {
		mocks.calls.push("reload");
	});
	Object.defineProperty(window, "location", {
		configurable: true,
		value: { reload: mocks.reload },
	});
});

afterEach(() => {
	cleanup();
	mocks.checkForUpdateNow.mockReset();
	mocks.reload.mockClear();
	if (originalLocation)
		Object.defineProperty(window, "location", originalLocation);
});

describe("UpdateGate", () => {
	it("shows the app while the minimum build is loading", () => {
		renderGate();
		expect(screen.getByText(CHILD_TEXT)).toBeInTheDocument();
		expect(
			screen.queryByText(`Update ${APP_NAME}`)
		).not.toBeInTheDocument();
	});

	it("shows the app when this build is newer than the minimum", () => {
		setMinBuild(OLD_MIN_BUILD);
		renderGate();
		expect(screen.getByText(CHILD_TEXT)).toBeInTheDocument();
		expect(
			screen.queryByText(`Update ${APP_NAME}`)
		).not.toBeInTheDocument();
	});

	it("replaces the app with the update notice when this build is too old", () => {
		setMinBuild(NEW_MIN_BUILD);
		renderGate();
		expect(screen.getByText(`Update ${APP_NAME}`)).toBeInTheDocument();
		expect(
			screen.getByText(
				"This version of the app is too old to keep working."
			)
		).toBeInTheDocument();
		expect(screen.queryByText(CHILD_TEXT)).not.toBeInTheDocument();
	});

	it("swaps to the update notice when the minimum build arrives later", () => {
		renderGate();
		expect(screen.getByText(CHILD_TEXT)).toBeInTheDocument();
		setMinBuild(NEW_MIN_BUILD);
		expect(screen.getByText(`Update ${APP_NAME}`)).toBeInTheDocument();
		expect(screen.queryByText(CHILD_TEXT)).not.toBeInTheDocument();
	});

	it("checks for the new build, then reloads, when Reload is clicked", async () => {
		setMinBuild(NEW_MIN_BUILD);
		renderGate();
		fireEvent.click(screen.getByRole("button", { name: "Reload" }));
		await vi.waitFor(() => {
			expect(mocks.reload).toHaveBeenCalledTimes(1);
		});
		expect(mocks.checkForUpdateNow).toHaveBeenCalledTimes(1);
		expect(mocks.calls).toEqual(["check", "reload"]);
	});

	it("skips reload when the worker is installing before updatefound fires", async () => {
		setMinBuild(NEW_MIN_BUILD);
		const pending = Promise.resolve(true);
		mocks.checkForUpdateNow.mockReturnValueOnce(pending);
		renderGate();
		fireEvent.click(screen.getByRole("button", { name: "Reload" }));
		expect(mocks.checkForUpdateNow).toHaveBeenCalledTimes(1);
		await pending;
		expect(mocks.reload).not.toHaveBeenCalled();
	});

	it("leaves reload to the updater when an update starts during the check", async () => {
		setMinBuild(NEW_MIN_BUILD);
		const check = deferred();
		const pending = check.promise.then(() => false);
		mocks.checkForUpdateNow.mockReturnValueOnce(pending);
		renderGate();
		fireEvent.click(screen.getByRole("button", { name: "Reload" }));
		expect(mocks.checkForUpdateNow).toHaveBeenCalledTimes(1);
		mocks.isUpdating = true;
		check.settle();
		await pending;
		expect(mocks.reload).not.toHaveBeenCalled();
	});

	it("does not reload until the update check settles", async () => {
		setMinBuild(NEW_MIN_BUILD);
		const check = deferred();
		mocks.checkForUpdateNow.mockReturnValueOnce(
			check.promise.then(() => false)
		);
		renderGate();
		fireEvent.click(screen.getByRole("button", { name: "Reload" }));
		await Promise.resolve();
		expect(mocks.reload).not.toHaveBeenCalled();
		check.settle();
		await vi.waitFor(() => {
			expect(mocks.reload).toHaveBeenCalledTimes(1);
		});
	});
});
