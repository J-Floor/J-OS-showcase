// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import type { JSX } from "solid-js";
import { afterEach, expect, test, vi } from "vitest";

// Plain text options: driving the real Ark listbox would test zag's machine,
// not which people the picker is given.
vi.mock("../../../shared/components/PersonOptions.tsx", async () => {
	const { For } = await import("solid-js");
	return {
		PersonOptions: (props: {
			people: { _id: string; firstName: string; lastName: string }[];
		}) => (
			<ul>
				<For each={props.people}>
					{(person) => (
						<li>{`${person.firstName} ${person.lastName}`}</li>
					)}
				</For>
			</ul>
		),
	};
});

vi.mock("../data/communityData.tsx", () => ({
	useHosts: () => ({
		data: () => [
			{ _id: "b1", firstName: "Bo", lastName: "Ard", tier: "board" },
			{ _id: "a1", firstName: "Ada", lastName: "Admin", tier: "admin" },
		],
		isLoading: () => false,
		error: () => {},
	}),
}));

// The real Root accepts only its own option parts as children, so the plain
// list above cannot sit inside it. Stand the Root in with a bare container
// that shows the placeholder, the way the trigger does.
vi.mock("@j-os/design-system", async (orig) => {
	const actual = await orig<typeof import("@j-os/design-system")>();
	return {
		...actual,
		Select: {
			...actual.Select,
			Root: (props: { placeholder?: string; children?: JSX.Element }) => (
				<div>
					<span>{props.placeholder}</span>
					{props.children}
				</div>
			),
		},
	};
});

import { HostSelect } from "./HostSelect.tsx";

afterEach(() => {
	cleanup();
});

test("offers every host the backend lists, admins included", async () => {
	render(() => <HostSelect value={null} onCommit={vi.fn()} />);
	expect(await screen.findByText("Ada Admin")).toBeInTheDocument();
	expect(screen.getByText("Bo Ard")).toBeInTheDocument();
});

test("does not filter the list it is given", async () => {
	render(() => <HostSelect value={null} onCommit={vi.fn()} />);
	expect(await screen.findAllByRole("listitem")).toHaveLength(2);
});

test("asks to pick a host", () => {
	render(() => <HostSelect value={null} onCommit={vi.fn()} />);
	expect(screen.getByText("Pick a host")).toBeInTheDocument();
});
