// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import { pickOption } from "../../../test-stubs/uiHelpers.ts";

import { PersonSelect } from "./PersonSelect.tsx";

afterEach(cleanup);

const PEOPLE = [
	{ _id: "p1", firstName: "Ada", lastName: "Lovelace" } as never,
	{ _id: "p2", firstName: "Alan", lastName: "Turing" } as never,
];

test("renders the selected person's name", () => {
	render(() => (
		<PersonSelect
			label="Leader"
			people={[PEOPLE[0]]}
			value={"p1" as never}
			onCommit={() => {}}
		/>
	));
	expect(screen.getAllByText("Ada Lovelace")[0]).toBeInTheDocument();
});

test("a cleared pick commits null, if the field allows clearing", async () => {
	const onCommit = vi.fn();
	render(() => (
		<PersonSelect
			label="Leader"
			people={[PEOPLE[0]]}
			value={"p1" as never}
			allowClearing
			onCommit={onCommit}
		/>
	));
	fireEvent.click(screen.getByRole("button", { name: /clear/i }));
	await waitFor(() => {
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(null, undefined);
	});
});

test("a pick has no clear control unless the field allows clearing", () => {
	render(() => (
		<PersonSelect
			label="Leader"
			people={[PEOPLE[0]]}
			value={"p1" as never}
			onCommit={() => {}}
		/>
	));
	expect(screen.queryByRole("button", { name: /clear/i })).toBeNull();
});

test("a required pick has no clear control, even if the field allows clearing", () => {
	render(() => (
		<PersonSelect
			label="Leader"
			people={[PEOPLE[0]]}
			value={"p1" as never}
			required
			allowClearing
			onCommit={() => {}}
		/>
	));
	expect(screen.queryByRole("button", { name: /clear/i })).toBeNull();
});

test("re-picking the old person during a save is sent", async () => {
	const onCommit = vi.fn(() => new Promise<never>(() => {}));
	render(() => (
		<PersonSelect
			label="Leader"
			people={PEOPLE}
			value={"p1" as never}
			onCommit={onCommit}
		/>
	));
	await pickOption("Leader", "Alan Turing");
	await pickOption("Leader", "Ada Lovelace");
	expect(onCommit.mock.calls).toEqual([
		["p2", undefined],
		["p1", undefined],
	]);
});
