// @vitest-environment happy-dom
import { cleanup, render } from "@solidjs/testing-library";
import { type Result, okAsync } from "neverthrow";
import { createSignal } from "solid-js";
import { afterEach, expect, test, vi } from "vitest";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { composeExpiry, SITE_TIMEZONE } from "../../../../convex/lib/time.ts";

import { AccessUntilControl } from "./AccessUntilControl.tsx";

type Person = Doc<"people">["_id"];

const { confirmMock, extendWindowMock, datePicker } = vi.hoisted(() => ({
	confirmMock: vi.fn(),
	extendWindowMock: vi.fn(() => okAsync(undefined)),
	// The props the control gave its DatePicker, captured for each render.
	datePicker: {
		props: undefined as
			| undefined
			| {
					onCommit: (
						iso: string,
						key: Person
					) => Promise<Result<unknown, { message: string }>>;
					onValueChange?: (value: string | null) => void;
			  },
	},
}));

vi.mock("@j-os/design-system", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@j-os/design-system")>();
	return {
		...actual,
		DatePicker: (props: {
			onCommit: (
				iso: string,
				key: Person
			) => Promise<Result<unknown, { message: string }>>;
			onValueChange?: (value: string | null) => void;
		}) => {
			datePicker.props = props;
			return null;
		},
	};
});

vi.mock("../actions/triage.ts", () => ({
	useTriage: () => ({ extendWindow: extendWindowMock }),
}));

vi.mock("../../../shared/confirm.tsx", () => ({
	useConfirm: () => confirmMock,
}));

afterEach(() => {
	cleanup();
	confirmMock.mockReset();
	extendWindowMock.mockClear();
});

const UNTIL = Date.parse("2027-06-01T12:00:00Z");
const P1 = "p1" as Person;
const P2 = "p2" as Person;

function renderWithPerson() {
	let showPerson!: (id: Person) => void;
	render(() => {
		const [personId, setPersonId] = createSignal<Person>(P1);
		showPerson = setPersonId;
		return (
			<AccessUntilControl
				personId={personId()}
				value={UNTIL}
				name={personId() === P1 ? "Gia Guest" : "Bo Other"}
			/>
		);
	});
	return { showPerson };
}

/** The commit of the DatePicker the control rendered last. */
function committer() {
	const commit = datePicker.props?.onCommit;
	if (!commit) throw new Error("DatePicker was not rendered");
	return commit;
}

test("a switch without a blur asks about the person the edit began on and writes to them", async () => {
	confirmMock.mockResolvedValue(true);
	const { showPerson } = renderWithPerson();
	datePicker.props?.onValueChange?.("2028-07-02");
	showPerson(P2);
	await committer()("2028-07-02", P1);
	expect(confirmMock).toHaveBeenCalledWith(
		expect.objectContaining({
			title: "Move Gia Guest's access to 2028-07-02?",
		})
	);
	expect(extendWindowMock).toHaveBeenCalledExactlyOnceWith(
		P1,
		composeExpiry("2028-07-02", SITE_TIMEZONE)?.utc
	);
});

test("cancelling the confirm after a switch without a blur writes nothing", async () => {
	confirmMock.mockResolvedValue(false);
	const { showPerson } = renderWithPerson();
	datePicker.props?.onValueChange?.("2028-07-02");
	showPerson(P2);
	const result = await committer()("2028-07-02", P1);
	expect(result.isErr()).toBe(true);
	expect(confirmMock).toHaveBeenCalledWith(
		expect.objectContaining({
			title: "Move Gia Guest's access to 2028-07-02?",
		})
	);
	expect(extendWindowMock).not.toHaveBeenCalled();
});

test("a date committed for the row on screen still asks, naming that person", async () => {
	confirmMock.mockResolvedValue(false);
	renderWithPerson();
	const commit = datePicker.props?.onCommit;
	if (!commit) throw new Error("DatePicker was not rendered");
	await commit("2028-07-02", P1);
	expect(confirmMock).toHaveBeenCalledWith(
		expect.objectContaining({
			title: "Move Gia Guest's access to 2028-07-02?",
		})
	);
});
