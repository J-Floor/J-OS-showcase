// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import type { PersonRow } from "../../../../convex/people.ts";
import { withRowDecisions } from "../../../../test-stubs/personRow.ts";

vi.mock("convex-solidjs", () => ({
	useMutation: () => ({ mutateAsync: vi.fn() }),
}));

import { HostSelectCell } from "./HostSelectCell.tsx";

afterEach(() => {
	cleanup();
});

function guestRow(fields: {
	hostName?: string;
	canSetHost?: boolean;
}): PersonRow {
	return {
		...withRowDecisions({ tier: "guest", stage: "active" }),
		_id: "g1",
		...fields,
	} as unknown as PersonRow;
}

test("shows the host name the server resolved", () => {
	render(() => <HostSelectCell row={guestRow({ hostName: "Bo Ard" })} />);
	expect(screen.getByText("Bo Ard")).toBeInTheDocument();
});

test("asks to pick a host when there is none", () => {
	render(() => <HostSelectCell row={guestRow({})} />);
	expect(screen.getByText("Pick a host")).toBeInTheDocument();
});

test("shows a dash, not a prompt, where no host can be set and none is named", () => {
	render(() => <HostSelectCell row={guestRow({ canSetHost: false })} />);
	expect(screen.getByText("—")).toBeInTheDocument();
	expect(screen.queryByText("Pick a host")).toBeNull();
});

test("shows the host read-only where the backend says no host can be set", () => {
	render(() => (
		<HostSelectCell
			row={guestRow({ hostName: "Bo Ard", canSetHost: false })}
		/>
	));
	expect(screen.getByText("Bo Ard")).toBeInTheDocument();
	expect(screen.queryByRole("button")).toBeNull();
});
