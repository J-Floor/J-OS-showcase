// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import type { PersonRow } from "../../../../convex/people.ts";
import { withRowDecisions } from "../../../../test-stubs/personRow.ts";

vi.mock("convex-solidjs", () => ({
	useMutation: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock("../data/communityData.tsx", () => ({
	useHosts: () => ({
		data: () => [],
		isLoading: () => false,
		error: () => {},
	}),
}));

import { EditableDetail } from "./PersonEditor.tsx";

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
		email: "guest@example.com",
		firstName: "Gia",
		lastName: "Guest",
		...fields,
	} as unknown as PersonRow;
}

test("the host row is a picker where the backend lets a host be set", () => {
	render(() => (
		<EditableDetail
			person={guestRow({ canSetHost: true })}
			isOpen={() => true}
		/>
	));
	expect(screen.getByText("Pick a host")).toBeInTheDocument();
});

test("a host someone already has is shown read-only where no host can be set", () => {
	render(() => (
		<EditableDetail
			person={guestRow({ hostName: "Bo Ard", canSetHost: false })}
			isOpen={() => true}
		/>
	));
	expect(screen.getByText("Bo Ard")).toBeInTheDocument();
	expect(screen.queryByText("Pick a host")).toBeNull();
	expect(screen.getByText("Hosted by")).toBeInTheDocument();
});

test("no host row at all where no host can be set and none is named", () => {
	render(() => (
		<EditableDetail
			person={guestRow({ canSetHost: false })}
			isOpen={() => true}
		/>
	));
	expect(screen.queryByText("Pick a host")).toBeNull();
	expect(screen.queryByText("Hosted by")).toBeNull();
});
