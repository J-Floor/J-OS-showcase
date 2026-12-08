// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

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

import { HostSelect } from "./HostSelect.tsx";

afterEach(() => {
	cleanup();
});

test("offers every host the backend lists, admins included", async () => {
	render(() => <HostSelect value={null} defaultOpen onCommit={vi.fn()} />);
	expect(
		await screen.findByRole("option", { name: "Ada Admin" })
	).toBeInTheDocument();
	expect(screen.getByRole("option", { name: "Bo Ard" })).toBeInTheDocument();
});

test("does not filter the list it is given", async () => {
	render(() => <HostSelect value={null} defaultOpen onCommit={vi.fn()} />);
	expect(await screen.findAllByRole("option")).toHaveLength(2);
});

test("asks to pick a host", () => {
	render(() => <HostSelect value={null} onCommit={vi.fn()} />);
	expect(screen.getByText("Pick a host")).toBeInTheDocument();
});

test("re-picking the old host while the new one is saving is sent", async () => {
	// The save never settles, so the new host stays pending.
	const onCommit = vi.fn<(value: string | null) => Promise<never>>(
		() => new Promise<never>(() => {})
	);
	render(() => (
		<HostSelect value={"b1" as never} defaultOpen onCommit={onCommit} />
	));
	fireEvent.click(await screen.findByRole("option", { name: "Ada Admin" }));
	fireEvent.click(screen.getByRole("combobox"));
	fireEvent.click(await screen.findByRole("option", { name: "Bo Ard" }));
	await waitFor(() => {
		expect(onCommit).toHaveBeenCalledTimes(2);
	});
	expect(onCommit.mock.lastCall?.[0]).toBe("b1");
});
