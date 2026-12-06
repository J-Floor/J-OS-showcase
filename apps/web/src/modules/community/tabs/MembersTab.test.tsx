// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@solidjs/testing-library";
import { errAsync, okAsync, type ResultAsync } from "neverthrow";
import { afterEach, expect, test, vi } from "vitest";

import type { PersonRow } from "../../../../convex/people.ts";
import {
	keyedAround,
	keyedIn,
	keyedValue,
	morphKeyOf,
	sheetSkeleton,
	titleAround,
	titleKeyOf,
} from "../../../../test-stubs/morphKeys.tsx";
import { withRowDecisions } from "../../../../test-stubs/personRow.ts";
import type { ClientError } from "../../../lib/call.ts";
import { ConfirmProvider } from "../../../shared/confirm.tsx";
import { DIALOG_CONTENT } from "../../../shared/dialogSelectors.ts";

// Ark's Dialog (the Sheet) mounts a Portal into document.body; unmount it
// between tests so nodes don't accumulate and slow later queries under load.
afterEach(cleanup);

const {
	kickOutMock,
	upgradeToMemberMock,
	extendWindowMock,
	moveManyMock,
	mutateAsyncMock,
} = vi.hoisted(() => ({
	kickOutMock: vi.fn((): ResultAsync<undefined, ClientError> =>
		okAsync(undefined)
	),
	upgradeToMemberMock: vi.fn(() => okAsync(undefined)),
	extendWindowMock: vi.fn(() => okAsync(undefined)),
	moveManyMock: vi.fn((): ResultAsync<undefined, ClientError> =>
		okAsync(undefined)
	),
	// Every sheet mutation (`people.update` among them): sends nothing back
	// unless a test says so.
	mutateAsyncMock: vi.fn<(args: unknown) => Promise<unknown> | undefined>(),
}));

vi.mock("../actions/triage.ts", () => ({
	useTriage: () => ({
		kickOut: kickOutMock,
		upgradeToMember: upgradeToMemberMock,
		extendWindow: extendWindowMock,
		moveMany: moveManyMock,
	}),
}));

// p1 and p3 are live (member.onboarding): each keeps a per-row Change role +
// Kick out button, and both are rows the batch loop actually reaches — two
// live rows, not one, so a regression that stopped `runBatch` after the first
// id would still show up here. p2 is a former member (former.active):
// the row's group buckets it "kicked_out", the backend refuses its kick out,
// so the batch bar leaves it out, and it lands in a different table group than
// p1/p3 — the fixture for the "stays in Members" property below.
//
// Group order (board, admin, core, member, not_onboarded, kicked_out) means
// p1 and p3 (both "not_onboarded") render before p2 ("kicked_out"), in their
// relative array order — i.e. on screen: Ada, Grace, then Alan.
const rows = [
	withRowDecisions({
		_id: "p1",
		_creationTime: 0,
		firstName: "Ada",
		lastName: "Lovelace",
		email: "ada@example.com",
		tier: "member",
		stage: "onboarding",
		// No `projectName` on this row at all — mirrors a person imported from
		// Notion, for whom only `venture.name` was ever written.
		venture: { name: "Engine Co" },
		status: {
			headline: "Member · onboarding",
			tone: "warning",
			flags: [],
			facts: [],
			boardTasks: [],
			since: "",
		},
	}),
	withRowDecisions({
		_id: "p3",
		_creationTime: 0,
		firstName: "Grace",
		lastName: "Hopper",
		email: "grace@example.com",
		tier: "member",
		stage: "onboarding",
		status: {
			headline: "Member · onboarding",
			tone: "warning",
			flags: [],
			facts: [],
			boardTasks: [],
			since: "",
		},
	}),
	withRowDecisions({
		_id: "p2",
		_creationTime: 0,
		firstName: "Alan",
		lastName: "Turing",
		email: "alan@example.com",
		tier: "former",
		formerOf: "member",
		stage: "active",
		status: {
			headline: "Former · active",
			tone: "neutral",
			flags: [],
			facts: [],
			boardTasks: [],
			since: "",
		},
	}),
] as unknown as PersonRow[];

/** Flip to simulate the roster query still loading (`data()` undefined). */
let isMembersLoading = false;
afterEach(() => {
	isMembersLoading = false;
	mutateAsyncMock.mockReset();
});

vi.mock("../data/communityData.tsx", async (importOriginal) => ({
	...(await importOriginal<typeof import("../data/communityData.tsx")>()),
	useMembers: () => ({
		data: () => (isMembersLoading ? undefined : rows),
	}),
}));

// memberColumns now calls useQuery(api.people.getAgreementUrl, ...) per row.
// Stub convex-solidjs so tests don't need a ConvexProvider.
vi.mock("convex-solidjs", () => ({
	useQuery: () => ({ data: () => {}, isLoading: () => true }),
	// `AgreementButton` resolves the document URL on click instead of holding a
	// per-row subscription, so the rows now need the raw client too.
	useConvexClient: () => ({ query: vi.fn(() => Promise.resolve(null)) }),
	useMutation: vi.fn(() => ({
		mutate: vi.fn(),
		mutateAsync: mutateAsyncMock,
		data: () => {},
		error: () => {},
		isLoading: () => false,
		reset: vi.fn(),
	})),
}));

import { MembersTab } from "./MembersTab.tsx";
import type { PersonSelection } from "./TabProps.ts";
import {
	checkRows,
	chipOf,
	openPanel,
	peek,
	renderWithSelection,
} from "./testSelection.tsx";

test("selecting all three rows and clicking Kick out sends both live rows in one move, not the former one", async () => {
	moveManyMock.mockClear();
	kickOutMock.mockClear();
	renderWithSelection((selection) => <MembersTab selection={selection} />);

	const checkboxes = screen.getAllByRole("checkbox");
	// index 0 is the select-all header checkbox; 1-3 are the data rows, in
	// group order: Ada (p1) and Grace (p3) — both "not_onboarded" — render
	// before Alan (p2, former/"kicked_out").
	fireEvent.click(checkboxes[1]);
	fireEvent.click(checkboxes[2]);
	fireEvent.click(checkboxes[3]);

	// "Kick out" names several controls: a per-row IconButton on each live row
	// and the batch-bar button. Scope to the batch bar — identified by its unique
	// "Clear selection" button — so we click the batch action (which loops the
	// selected rows), not a single row's button. Names are matched with a regex
	// because every Button keeps an always-mounted Spinner whose "Loading" label
	// is appended to the computed accessible name (e.g. "Clear selection Loading").
	const clear = await screen.findByRole("button", {
		name: /clear selection/i,
	});
	const batchBar = clear.parentElement!;
	const kickButton = within(batchBar).getByRole("button", {
		name: /kick out/i,
	});
	fireEvent.click(kickButton);

	// The row's group buckets p2 (former) as "kicked_out", and the backend
	// refuses its kick out, so the batch bar leaves it out — the loop runs over
	// BOTH live rows (p1, p3), which is what actually exercises the loop: a
	// regression that stopped `runBatch` after its first id would still pass a
	// single-row assertion but fails this one.
	await waitFor(() => {
		expect(moveManyMock).toHaveBeenCalledExactlyOnceWith(["p1", "p3"], {
			type: "KICK_OUT",
		});
	});
	expect(kickOutMock).not.toHaveBeenCalled();
});

test("MemberManagement: clicking a row opens the sheet showing that person's email", async () => {
	const { container } = renderWithSelection((selection) => (
		<MembersTab selection={selection} />
	));

	// Click the first name cell in the first data row.
	// Use getAllByText to handle any DOM leftovers from prior renders in the file.
	const adaCell = within(container).getAllByText("Ada")[0];
	fireEvent.click(adaCell);

	await waitFor(() => {
		expect(screen.getByText("ada@example.com")).toBeInTheDocument();
	});
});

test("MemberManagement: sheet body contains no inputs or textareas (read-only)", async () => {
	const { container } = renderWithSelection((selection) => (
		<MembersTab selection={selection} />
	));

	const adaCell = within(container).getAllByText("Ada")[0];
	fireEvent.click(adaCell);

	// Wait for the panel to be OPEN, not merely for the person's details to be
	// somewhere in the document: a sheet that mounts shut is held closed for
	// one task, so zag sees a real false-to-true change (see Sheet).
	await waitFor(() => {
		expect(openPanel()).not.toBeNull();
	});

	// Scope the "no inputs" check to the Ark Dialog content panel so we don't
	// accidentally pick up inputs in the table (e.g. filter inputs). Ark renders
	// Dialog.Content as DIALOG_CONTENT.
	const dialogElement = openPanel();
	expect(dialogElement).not.toBeNull();
	// Read-only means the PROFILE is display-only. The one editable control that
	// remains is the always-available board-notes composer — you can leave a note
	// without entering edit mode — so assert it is the only one.
	const editables = [
		...(dialogElement ?? document.body).querySelectorAll("input, textarea"),
	];
	expect(editables).toHaveLength(1);
	expect(editables[0]).toHaveAttribute("placeholder", "Add a note…");
});

test("MemberManagement: sheet has Prev (disabled) and Next arrows; Next advances to second row", async () => {
	const { container } = renderWithSelection((selection) => (
		<MembersTab selection={selection} />
	));

	// Click the first data row to open the sheet
	const adaCell = within(container).getAllByText("Ada")[0];
	fireEvent.click(adaCell);

	// The panel, not merely the person's details: a sheet that mounts shut is
	// held closed for one task so zag sees a real false-to-true change (see
	// Sheet), and its header does not exist until it is actually open.
	await waitFor(() => {
		expect(openPanel()).not.toBeNull();
	});

	// Locate the dialog content panel; the Sheet uses a plain <header> inside it
	// (not Ark's Dialog.Header), so we scope to the content panel and find the
	// SheetNav buttons (Previous / Next) within it.
	// Note: disabled SheetNav buttons are wrapped in MakeDisablable's Tooltip span,
	// which makes them inaccessible to the standard AT query; use `hidden: true`.
	const dialogContent = openPanel();
	expect(dialogContent).not.toBeNull();

	// Both arrows render in the sheet header
	const prevButton = within(dialogContent ?? document.body).getByRole(
		"button",
		{
			name: /previous/i,
			hidden: true,
		}
	);
	const nextButton = within(dialogContent ?? document.body).getByRole(
		"button",
		{
			name: /next/i,
			hidden: true,
		}
	);
	// Previous button should be disabled (first row in list)
	expect(prevButton).toBeDisabled();

	// `onDisplayedRowsChange` fires via a reactive effect once the table renders;
	// wait for it to propagate so the nav has the full list and Next is enabled.
	await waitFor(() => {
		expect(nextButton).not.toBeDisabled();
	});

	// Click Next → sheet should now show the second row's email. Second in
	// display order is Grace (p3): both p1 and p3 are "not_onboarded", ahead of
	// Alan's "kicked_out" group.
	fireEvent.click(nextButton);
	await waitFor(() => {
		expect(screen.getAllByText("grace@example.com")[0]).toBeInTheDocument();
	});
});

test("MemberManagement: per-row Change role icon opens the role dialog with role options", async () => {
	const { container } = renderWithSelection((selection) => (
		<MembersTab selection={selection} />
	));

	// Find the "Change role" icon buttons in the data rows' actions column and
	// click the first one. Grouping puts p1 (member.onboarding, "not_onboarded")
	// ahead of p2 (former, "kicked_out"), so this is p1's button.
	// legalEvents("member.onboarding") = ONBOARDING_PROGRESSED, KICK_OUT,
	// MARK_LEFT, SET_ROLE → core/board/admin (via SET_ROLE) + left + kick = 5
	// moves ("member" is suppressed as the tier they already hold).
	const changeRoleBtns = within(container).getAllByRole("button", {
		name: /change role/i,
	});
	fireEvent.click(changeRoleBtns[0]);

	// The dialog renders its content — incl. the Segment's five
	// role options — asynchronously on open; wait for them to render.
	await waitFor(() => {
		expect(
			document.querySelectorAll(
				'[data-scope="segment-group"][data-part="item"]'
			).length
		).toBeGreaterThanOrEqual(5);
	});
});

test("MemberManagement: selecting rows and clicking batch Change role opens the role dialog", async () => {
	renderWithSelection((selection) => <MembersTab selection={selection} />);

	// Ada (p1, member.onboarding) and Alan (p2, former.active) specifically —
	// index 2 is Grace (p3, also member.onboarding), whose intersection with
	// Ada would be a no-op (same state) rather than the degraded-to-SET_ROLE
	// scenario this test documents.
	const checkboxes = screen.getAllByRole("checkbox");
	fireEvent.click(checkboxes[1]);
	fireEvent.click(checkboxes[3]);

	// Scope to the batch bar (identified by its unique "Clear selection" button).
	const clear = await screen.findByRole("button", {
		name: /clear selection/i,
	});
	const batchBar = clear.parentElement!;
	const changeRoleButton = within(batchBar).getByRole("button", {
		name: /change role/i,
	});
	fireEvent.click(changeRoleButton);

	// ChangeRoleDialog renders its content asynchronously on open.
	// legalEvents("member.onboarding") ∩ legalEvents("former.active") = { SET_ROLE }
	// only, which still yields all four role destinations ("member" is not
	// suppressed here, because the former row isn't a member).
	await waitFor(() => {
		expect(
			document.querySelectorAll(
				'[data-scope="segment-group"][data-part="item"]'
			).length
		).toBeGreaterThanOrEqual(4);
	});
});

test("MemberManagement: batch Kick out button is still present after the Change role refactor", async () => {
	renderWithSelection((selection) => <MembersTab selection={selection} />);

	const checkboxes = screen.getAllByRole("checkbox");
	fireEvent.click(checkboxes[1]);

	const clear = await screen.findByRole("button", {
		name: /clear selection/i,
	});
	const batchBar = clear.parentElement!;
	const kickOutButton = within(batchBar).getByRole("button", {
		name: /kick out/i,
	});
	expect(kickOutButton).toBeInTheDocument();
});

test("MemberManagement: per-row Kick out icon is still present after the Change role refactor", () => {
	const { container } = renderWithSelection((selection) => (
		<MembersTab selection={selection} />
	));

	// The "Kick out" icon button should still exist in the per-row actions area.
	// There will be one per non-kicked-out row; just confirm at least one exists.
	const kickOutBtns = within(container).getAllByRole("button", {
		name: /kick out/i,
	});
	expect(kickOutBtns.length).toBeGreaterThan(0);
});

test("groups a former member under Kicked out, and does not restate that in the row", () => {
	renderWithSelection((selection) => <MembersTab selection={selection} />);
	// p2 (tier: "former", formerOf: "member") buckets under the "Kicked out"
	// group heading — placement follows the LAST tier, so a former member stays
	// in the Members tab rather than disappearing or moving tab.
	expect(
		screen.getByRole("button", { name: /Kicked out/ })
	).toBeInTheDocument();
	// And the rows themselves stay quiet. Every fixture here carries
	// `flags: []`, so the Flags column renders nothing — the old Status column
	// repeated each row's tier and stage under a group header that had just
	// said the same thing, which is what taught the board to skip the column.
	expect(screen.queryByText("Member · onboarding")).toBeNull();
	expect(screen.queryByText("Former · active")).toBeNull();
});

test("a former member who left is grouped under Alumni, not Kicked out", () => {
	const alumni = withRowDecisions({
		_id: "p4",
		_creationTime: 0,
		firstName: "Edsger",
		lastName: "Dijkstra",
		email: "edsger@example.com",
		tier: "former",
		formerOf: "member",
		formerReason: "left",
		stage: "active",
		status: {
			headline: "Former · active",
			tone: "neutral",
			flags: [],
			facts: [],
			boardTasks: [],
			since: "",
		},
	}) as unknown as PersonRow;
	rows.push(alumni);
	try {
		renderWithSelection((selection) => (
			<MembersTab selection={selection} />
		));
		expect(
			screen.getByRole("button", { name: /Alumni/ })
		).toBeInTheDocument();
	} finally {
		rows.pop();
	}
});

test("a flag on a row IS rendered — the column is quiet, not dead", () => {
	// Same table, one row given something worth saying. Without this the test
	// above passes just as well against a column that renders nothing ever.
	const original = rows[0].status;
	rows[0].status = {
		...original,
		flags: [{ id: "agreement_missing", variant: "member" }],
	};
	try {
		renderWithSelection((selection) => (
			<MembersTab selection={selection} />
		));
		expect(
			screen.getByText("Member agreement not signed")
		).toBeInTheDocument();
	} finally {
		rows[0].status = original;
	}
});

test("Venture column renders venture.name for a person with no projectName (the import's shape)", () => {
	renderWithSelection((selection) => <MembersTab selection={selection} />);
	expect(screen.getByText("Engine Co")).toBeInTheDocument();
});

test("opens a person's sheet when the URL named them", async () => {
	// Global search links to `?person=<id>`; the page's selection reads it and
	// hands it down. Without this the link lands on the tab and the board still
	// has to find the row by eye.
	renderWithSelection((selection) => <MembersTab selection={selection} />, {
		path: "/community?person=p1",
	});
	await waitFor(() => {
		expect(screen.getByText("ada@example.com")).toBeInTheDocument();
	});
});

test("a deep link opened while the roster loads shows the sheet skeleton", async () => {
	// The deep-link id can arrive before the roster's query has answered, so
	// the sheet must open on the loading skeleton, not a blank name.
	isMembersLoading = true;
	renderWithSelection(
		(selection) => <MembersTab selection={selection} active />,
		{ path: "/community?person=p1" }
	);
	await waitFor(() => {
		expect(openPanel()).not.toBeNull();
	});
	expect(sheetSkeleton()).toBeInTheDocument();
	// Shaped like the loaded PersonDetail, not the generic bars.
	expect(screen.getByText("Email")).toBeInTheDocument();
});

test("a person from another roster opens no sheet here", async () => {
	// All three tabs share one selection and stay mounted, so a tab whose loaded
	// roster lacks the person must stay shut — and must not shimmer forever
	// waiting for a row that is never coming.
	renderWithSelection((selection) => <MembersTab selection={selection} />, {
		path: "/community?person=missing",
	});
	// Wait for the sheet's panel to exist, then judge it: a bare timer would
	// race the Sheet's own mount timer.
	await waitFor(() => {
		expect(document.querySelector(DIALOG_CONTENT)).not.toBeNull();
	});
	expect(openPanel()).toBeNull();
	expect(sheetSkeleton()).toBeNull();
});

test("opening a row from the table puts them in the URL", async () => {
	// Opening someone from the TABLE has to put them in the address bar, or the
	// sheet cannot be linked to or reloaded into.
	const { container, url } = renderWithSelection((selection) => (
		<MembersTab selection={selection} />
	));
	expect(url()).not.toContain("person=");

	fireEvent.click(within(container).getAllByText("Ada")[0]);
	await waitFor(() => {
		expect(url()).toContain("person=p1");
	});
});

test("closes its sheet when the person leaves the URL", async () => {
	// The page closes the selection when a tab is picked. A sheet left open
	// reappears stacked under the next one.
	let selection!: PersonSelection;
	renderWithSelection(
		(created) => {
			selection = created;
			return <MembersTab selection={created} />;
		},
		{ path: "/community?person=p1" }
	);
	await waitFor(() => {
		expect(openPanel()).not.toBeNull();
	});

	selection.close(false);
	await waitFor(() => {
		expect(openPanel()).toBeNull();
	});
});

test("batch Kick out's confirm names the count that will actually be affected, not the count selected", async () => {
	// p1 and p3 are live ("not_onboarded"); p2 is former ("kicked_out") and the
	// kick-out descriptor's `can` excludes it, same as the per-row button. All
	// three get selected, so the dialog must say 2 — not 3 — or the board is
	// told it is about to affect someone the click will not touch.
	kickOutMock.mockClear();
	renderWithSelection((selection) => (
		<ConfirmProvider>
			<MembersTab selection={selection} />
		</ConfirmProvider>
	));

	const checkboxes = screen.getAllByRole("checkbox");
	fireEvent.click(checkboxes[1]);
	fireEvent.click(checkboxes[2]);
	fireEvent.click(checkboxes[3]);

	const clear = await screen.findByRole("button", {
		name: /clear selection/i,
	});
	const batchBar = clear.parentElement!;
	const kickButton = within(batchBar).getByRole("button", {
		name: /kick out/i,
	});
	fireEvent.click(kickButton);

	await waitFor(() => {
		expect(
			screen.getByText(/Revoke access for 2 person\(s\)\?/)
		).toBeInTheDocument();
	});
	expect(screen.queryByText(/Revoke access for 3 person\(s\)\?/)).toBeNull();
});

test("pressing K kicks out the person the open sheet is showing", async () => {
	kickOutMock.mockClear();
	const { container } = renderWithSelection((selection) => (
		<MembersTab selection={selection} />
	));

	// Ada (p1) is "member.onboarding" → group "not_onboarded", not
	// "kicked_out" — a legal Kick out target.
	const adaCell = within(container).getAllByText("Ada")[0];
	fireEvent.click(adaCell);
	await waitFor(() => {
		expect(openPanel()).not.toBeNull();
	});

	// The sheet being open is enough on its own to make the scope "active"
	// — no `active` prop needed — and the open sheet's person wins the key
	// over anything else on the roster underneath it.
	fireEvent.keyDown(document, { key: "k" });
	await waitFor(() => {
		expect(kickOutMock).toHaveBeenCalledWith("p1");
	});
});

test("K does nothing while this tab is not the one on screen and no sheet is open", async () => {
	kickOutMock.mockClear();
	renderWithSelection((selection) => <MembersTab selection={selection} />);

	// Nothing opened, `active` left unset (defaults to `false`): a
	// background tab's own action keys must stay dead, or a hidden tab's
	// rows would kick people out from under whichever tab is actually
	// showing.
	const grid = screen.getByRole("grid");
	grid.focus();
	fireEvent.keyDown(grid, { key: "ArrowDown" });
	fireEvent.keyDown(document, { key: "k" });
	// `kickOut()` is async (it `await`s a confirm step before the mutation),
	// so a call that DID start would only reach the mock a couple of
	// microtasks later — asserting `not.toHaveBeenCalled()` immediately
	// would pass whether or not `active` correctly blocked anything. A real
	// macrotask tick lets any wrongly-started chain finish before the check,
	// so this actually pins the gate rather than racing it.
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(kickOutMock).not.toHaveBeenCalled();
});

test("K kicks out the focused row once this tab is marked active", async () => {
	kickOutMock.mockClear();
	renderWithSelection((selection) => (
		<MembersTab selection={selection} active />
	));

	// `autofocusFirstRow` puts the ring on the first displayed row at mount, so no
	// keypress is needed to reach it. Members has no `initialColumnSorting`, so the
	// displayed order is the fixture's own (p1, p3, p2) — the ring starts on p1
	// (Ada).
	// The table claims focus once it is live, and the ring (and so the focused
	// row the letter acts on) shows only while focus is within it.
	await waitFor(() => {
		expect(screen.getByRole("grid")).toHaveFocus();
	});
	fireEvent.keyDown(document, { key: "k" });
	await waitFor(() => {
		expect(kickOutMock).toHaveBeenCalledWith("p1");
	});
});

test("a refused batch kick out shows why, keeps the selection and clears when the sheet opens", async () => {
	moveManyMock.mockClear();
	moveManyMock.mockReturnValueOnce(
		errAsync({ code: "Forbidden", message: "You can't do that." })
	);
	const { container } = renderWithSelection((selection) => (
		<MembersTab selection={selection} />
	));
	const checkboxes = screen.getAllByRole("checkbox");
	fireEvent.click(checkboxes[1]);
	fireEvent.click(checkboxes[2]);
	const clear = await screen.findByRole("button", {
		name: /clear selection/i,
	});
	fireEvent.click(
		within(clear.parentElement!).getByRole("button", { name: /kick out/i })
	);

	expect(await screen.findByRole("alert")).toHaveTextContent(
		"You can't do that."
	);
	// The batch went as one call, which was refused as a whole.
	expect(moveManyMock).toHaveBeenCalledTimes(1);
	expect(screen.getAllByRole("checkbox")[1]).toBeChecked();
	expect(screen.getAllByRole("checkbox")[2]).toBeChecked();

	// Opening someone's sheet drops a failure that was not theirs.
	fireEvent.click(within(container).getAllByText("Alan")[0]);
	await waitFor(() => {
		expect(openPanel()).not.toBeNull();
	});
	expect(screen.queryByRole("alert")).toBeNull();
});

test("the row's name cells and the sheet title's name halves carry the same field keys", async () => {
	const { container } = renderWithSelection((selection) => (
		<MembersTab selection={selection} />
	));
	// The row's title cell flies by its column id; the last name is a keyed
	// cell.
	const title = within(container)
		.getAllByText("Ada")
		.map((element) => titleAround(element))
		.find((element) => element !== null);
	expect(titleKeyOf(title)).toBe("firstName");
	expect(
		morphKeyOf(keyedAround(within(container).getAllByText("Lovelace")[0]))
	).toBe("lastName");

	fireEvent.click(within(container).getAllByText("Ada")[0]);
	await waitFor(() => {
		expect(openPanel()).not.toBeNull();
	});
	const sheetTitle = openPanel()?.querySelector('[data-part="title"]');
	expect(sheetTitle).toHaveTextContent("Ada Lovelace");
	expect(keyedValue(sheetTitle, "firstName")).toHaveTextContent(/^Ada$/);
	expect(keyedValue(sheetTitle, "lastName")).toHaveTextContent(/^Lovelace$/);
});

test("the Venture cell and the sheet's Venture value share a key, and every key is claimed once in edit mode", async () => {
	const { container } = renderWithSelection((selection) => (
		<MembersTab selection={selection} />
	));
	expect(
		morphKeyOf(keyedAround(within(container).getByText("Engine Co")))
	).toBe("ventureName");

	fireEvent.click(within(container).getAllByText("Ada")[0]);
	await waitFor(() => {
		expect(openPanel()).not.toBeNull();
	});
	const panel = openPanel() ?? document.body;
	expect(keyedValue(panel, "ventureName")).toHaveTextContent("Engine Co");

	fireEvent.keyDown(document, { key: "e" });
	await waitFor(() => {
		expect(
			within(panel).getByDisplayValue("Engine Co")
		).toBeInTheDocument();
	});
	for (const key of ["firstName", "lastName", "ventureName", "email"])
		expect(keyedIn(panel, key)).toHaveLength(1);
});

test("the batch Change role dialog stays mounted through its close after a successful move", async () => {
	moveManyMock.mockClear();
	renderWithSelection((selection) => <MembersTab selection={selection} />);

	const checkboxes = screen.getAllByRole("checkbox");
	fireEvent.click(checkboxes[1]);
	fireEvent.click(checkboxes[2]);
	const clear = await screen.findByRole("button", {
		name: /clear selection/i,
	});
	fireEvent.click(
		within(clear.parentElement!).getByRole("button", {
			name: /change role/i,
		})
	);
	await waitFor(() => {
		expect(openPanel()).not.toBeNull();
	});
	const dialog = openPanel()!;

	// p1 and p3 are member.onboarding: Admin is reachable through SET_ROLE.
	await waitFor(() => {
		expect(screen.getAllByRole("radio").length).toBeGreaterThan(0);
	});
	const radio = screen
		.getAllByRole<HTMLInputElement>("radio")
		.find((candidate) => candidate.value === "admin");
	fireEvent.click(radio!);
	await waitFor(() => {
		expect(
			within(dialog).getByRole("button", { name: /change role/i })
		).not.toBeDisabled();
	});
	fireEvent.click(
		within(dialog).getByRole("button", { name: /change role/i })
	);

	await waitFor(() => {
		expect(moveManyMock).toHaveBeenCalledExactlyOnceWith(["p1", "p3"], {
			type: "SET_ROLE",
			tier: "admin",
		});
	});
	// A successful move clears the selection, which takes the selection bar
	// away. The dialog does not live in the bar, so it is still there to
	// animate out rather than being unmounted mid-close.
	await waitFor(() => {
		expect(
			screen.queryByRole("button", { name: /clear selection/i })
		).toBeNull();
	});
	expect(dialog.isConnected).toBe(true);
	await waitFor(() => {
		expect(dialog).toHaveAttribute("data-state", "closed");
	});
});

/** Opens Ada's sheet in edit mode and renames her; the sheet's save status. */
async function renameAda(): Promise<HTMLElement> {
	const { container } = renderWithSelection((selection) => (
		<MembersTab selection={selection} />
	));
	fireEvent.click(within(container).getAllByText("Ada")[0]);
	await waitFor(() => {
		expect(openPanel()).not.toBeNull();
	});
	const panel = openPanel() ?? document.body;
	fireEvent.keyDown(document, { key: "e" });
	const field = await within(panel).findByDisplayValue("Ada");
	fireEvent.input(field, { target: { value: "Augusta" } });
	fireEvent.blur(field);
	return within(panel).getByRole("status", { name: "Save status" });
}

test("a member sheet edit says Saving… while people.update runs, then Changes saved", async () => {
	let resolve!: () => void;
	mutateAsyncMock.mockImplementationOnce(
		() =>
			new Promise<void>((onResolve) => {
				resolve = onResolve;
			})
	);
	const status = await renameAda();
	expect(mutateAsyncMock).toHaveBeenCalledWith({
		id: "p1",
		firstName: "Augusta",
	});
	await waitFor(() => {
		expect(status).toHaveTextContent("Saving…");
	});
	resolve();
	await waitFor(() => {
		expect(status).toHaveTextContent("Changes saved");
	});
});

test("a refused people.update says Couldn't save; Retry sends it again", async () => {
	mutateAsyncMock.mockRejectedValueOnce(new Error("offline"));
	const status = await renameAda();
	await waitFor(() => {
		expect(status).toHaveTextContent("Couldn't save");
	});
	mutateAsyncMock.mockResolvedValueOnce(null);
	fireEvent.click(within(status).getByRole("button", { name: /Retry/ }));
	await waitFor(() => {
		expect(status).toHaveTextContent("Changes saved");
	});
	expect(mutateAsyncMock).toHaveBeenCalledTimes(2);
	expect(mutateAsyncMock).toHaveBeenLastCalledWith({
		id: "p1",
		firstName: "Augusta",
	});
});

test("the selection bar's Change role and Kick out show their keys while peeking", async () => {
	renderWithSelection((selection) => <MembersTab selection={selection} />, {
		peekable: true,
	});
	const bar = await checkRows(1);
	peek();
	expect(
		chipOf(within(bar).getByRole("button", { name: /change role/i }))
	).toBe("R");
	expect(chipOf(within(bar).getByRole("button", { name: /kick out/i }))).toBe(
		"K"
	);
});

test("K with rows checked asks once, like the bar's Kick out, then sends every row it applies to in one move and unchecks them", async () => {
	moveManyMock.mockClear();
	renderWithSelection((selection) => (
		<ConfirmProvider>
			<MembersTab selection={selection} active />
		</ConfirmProvider>
	));
	await checkRows(1, 2, 3);
	fireEvent.keyDown(document.body, { key: "k" });
	// One question for the rows K applies to (p2 is already out), not one
	// per person.
	const prompt = await screen.findByText(/Revoke access for 2 person\(s\)\?/);
	expect(screen.getAllByText(/Revoke access for/)).toHaveLength(1);
	const dialog = await screen.findByRole("dialog", { name: /kick out/i });
	expect(dialog).toContainElement(prompt);
	fireEvent.click(within(dialog).getByRole("button", { name: /^kick out/i }));
	await waitFor(() => {
		expect(moveManyMock).toHaveBeenCalledExactlyOnceWith(["p1", "p3"], {
			type: "KICK_OUT",
		});
	});
	await waitFor(() => {
		expect(
			screen.queryByRole("button", { name: /clear selection/i })
		).toBeNull();
	});
});
