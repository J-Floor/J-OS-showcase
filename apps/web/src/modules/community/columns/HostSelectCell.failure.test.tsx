// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { ConvexError } from "convex/values";
import { afterEach, expect, test, vi } from "vitest";

import type { PersonRow } from "../../../../convex/people.ts";
import { withRowDecisions } from "../../../../test-stubs/personRow.ts";

const { setHost } = vi.hoisted(() => ({ setHost: vi.fn() }));

vi.mock("convex-solidjs", () => ({
	useMutation: () => ({ mutateAsync: setHost }),
}));

// The real picker is an Ark listbox in a portal; what matters here is only
// that choosing a host commits it.
vi.mock("./HostSelect.tsx", () => ({
	HostSelect: (props: { onCommit: (id: unknown) => void }) => (
		<button
			type="button"
			onClick={() => {
				props.onCommit("s2");
			}}
		>
			pick another host
		</button>
	),
}));

import { HostSelectCell } from "./HostSelectCell.tsx";

afterEach(() => {
	cleanup();
	setHost.mockReset();
});

const row = {
	...withRowDecisions({ tier: "guest", stage: "active" }),
	_id: "g1",
	hostedById: "s1",
	hostName: "Bo Ard",
	canSetHost: true,
} as unknown as PersonRow;

test("a refused host change shows why in the cell and keeps the previous host", async () => {
	setHost.mockRejectedValueOnce(
		new ConvexError({ code: "Forbidden", message: "You can't do that." })
	);
	render(() => <HostSelectCell row={row} />);
	fireEvent.click(screen.getByRole("button", { name: "Bo Ard" }));
	fireEvent.click(screen.getByRole("button", { name: "pick another host" }));

	expect(await screen.findByRole("alert")).toHaveTextContent(
		"You can't do that."
	);
	expect(screen.getByRole("button", { name: "Bo Ard" })).toBeInTheDocument();
});
