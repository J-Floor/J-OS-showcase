// @vitest-environment happy-dom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import { DEV_BUILD, NO_BUILD } from "../../../../convex/lib/builds.ts";

const builds = [
	{ build: "2026-12-12T10:31Z.abc1234", viewerDays: 7 },
	{ build: NO_BUILD, viewerDays: 2 },
];

vi.mock("../../../shared/data/useQuery.ts", () => ({
	useQuery: () => ({
		data: () => builds,
		isStale: () => false,
		isLoading: () => false,
		error: () => {},
		refetch: () => {},
	}),
}));

import { ActiveBuilds, buildLabel } from "./ActiveBuilds.tsx";

afterEach(cleanup);

test("labels no build, the dev build and a real build id", () => {
	expect(buildLabel(NO_BUILD)).toBe("Before build tracking");
	expect(buildLabel(DEV_BUILD)).toBe("Development");
	expect(buildLabel("2026-12-12T10:31Z.abc1234")).toBe(
		"2026-12-12 10:31 · abc1234"
	);
	expect(buildLabel("garbage")).toBe("garbage");
});

test("shows one row per build with its viewer-days", () => {
	render(() => <ActiveBuilds />);
	expect(screen.getByText("Active builds (7 days)")).toBeVisible();
	expect(screen.getByText("2026-12-12 10:31 · abc1234")).toBeVisible();
	expect(screen.getByText("Before build tracking")).toBeVisible();
	const counts = [...document.querySelectorAll("li span:last-of-type")].map(
		(count) => count.textContent
	);
	expect(counts).toEqual(["7", "2"]);
});
