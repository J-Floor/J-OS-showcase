// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { ok } from "neverthrow";
import { afterEach, expect, test, vi } from "vitest";

import type { PersonRow } from "../../../../convex/people.ts";
import { withRowDecisions } from "../../../../test-stubs/personRow.ts";
import { personFields } from "../fields.ts";

const { mutateAsync } = vi.hoisted(() => ({
	mutateAsync: vi.fn(() => Promise.resolve(ok(undefined))),
}));
vi.mock("convex-solidjs", () => ({
	useMutation: () => ({ mutateAsync }),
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
	mutateAsync.mockClear();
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

test("blanking the first name and blurring sends nothing and says it is required", () => {
	render(() => (
		<EditableDetail
			person={guestRow({ canSetHost: false })}
			isOpen={() => true}
		/>
	));
	const firstName = screen.getByRole("textbox", {
		name: personFields.firstName.label,
	});
	fireEvent.input(firstName, { target: { value: "" } });
	fireEvent.blur(firstName);
	expect(mutateAsync).not.toHaveBeenCalled();
	expect(screen.getByText("Required.")).toBeInTheDocument();
});
