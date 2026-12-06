// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { errAsync, okAsync, type ResultAsync } from "neverthrow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { ClientError } from "../../../lib/call.ts";

const { decideMany } = vi.hoisted(() => ({
	decideMany: vi.fn<
		(
			ids: unknown,
			decision: unknown,
			onChunkDone?: (ids: string[]) => void
		) => ResultAsync<null, ClientError>
	>(() => okAsync(null)),
}));

vi.mock("./triage.ts", () => ({ useTriage: () => ({ decideMany }) }));
// Stubbed down to the one thing this dialog cares about — that a host was
// chosen. Driving the real Ark listbox here would be testing zag's machine,
// which zag already tests, and the dialog's own rule (host required, date not)
// would be buried under the mechanics of opening a portalled listbox.
vi.mock("../columns/HostSelect.tsx", () => ({
	HostSelect: (props: { onCommit: (id: unknown) => void }) => (
		<button
			type="button"
			data-scope="select"
			data-part="trigger"
			onClick={() => {
				props.onCommit("board1");
			}}
		>
			pick host
		</button>
	),
}));

import { GuestExpiryProvider, useGuestExpiry } from "./guestExpiry.tsx";

// jsdom gap ark-ui touches: the Select trigger releases pointer capture.
if (
	!(Element.prototype as { releasePointerCapture?: unknown })
		.releasePointerCapture
) {
	Element.prototype.releasePointerCapture = () => {};
}

/** Stands in for the "Make guest" button on a row or in the sheet. */
function Harness(props: { ids: Id<"people">[] }) {
	const request = useGuestExpiry();
	return (
		<button
			type="button"
			onClick={() => {
				request(props.ids);
			}}
		>
			make guest
		</button>
	);
}

/** Renders the provider, opens the dialog the way the console does, and waits
 *  for it. The dialog stays MOUNTED while closed (that is what lets it animate
 *  in and out), so waiting on the `dialog` role — which ignores a hidden
 *  subtree — is what actually proves it opened. */
async function open(
	ids = ["applicant1" as Id<"people">]
): Promise<HTMLElement> {
	render(() => (
		<GuestExpiryProvider>
			<Harness ids={ids} />
		</GuestExpiryProvider>
	));
	fireEvent.click(screen.getByRole("button", { name: /make guest/i }));
	await waitFor(() => screen.getByRole("dialog"));
	return screen.getByRole("button", { name: /grant guest access/i });
}

function chooseHost(): void {
	fireEvent.click(screen.getByRole("button", { name: /pick host/i }));
}

afterEach(cleanup);
beforeEach(() => {
	decideMany.mockClear();
});

describe("the make-guest dialog", () => {
	it("grants open-ended access when no expiry date is chosen", async () => {
		// The expiry USED to be optional and has to stay that way: the board
		// grants residents with no end date in sight. The lifecycle cutover made
		// `until` mandatory, which took the capability away without anyone
		// deciding to.
		await open();
		chooseHost();
		// Re-queried, not reused: the disabled Button carries a reason tooltip
		// and swaps its own node when the reason goes away, so the handle from
		// before the host was picked points at a node no longer on screen.
		const grant = await waitFor(() => {
			const button = screen.getByRole("button", {
				name: /grant guest access/i,
			});
			expect(button).not.toBeDisabled();
			return button;
		});
		fireEvent.click(grant);
		await Promise.resolve();
		expect(decideMany).toHaveBeenCalledWith(
			["applicant1"],
			{
				kind: "guest",
				// No date chosen → no window to send.
				until: undefined,
				hostedById: "board1",
				blockDoor: false,
			},
			expect.any(Function)
		);
	});

	it("puts the caret on the host picker on the first open", async () => {
		// The dialog would otherwise leave focus on its own panel: the picker is
		// the one field the board has to fill.
		await open();
		await waitFor(() => {
			expect(
				screen.getByRole("button", { name: /pick host/i })
			).toHaveFocus();
		});
	});

	it("still refuses to approve without a host", async () => {
		// The one field that is genuinely required: a guest with no host has
		// nobody to ask when something goes wrong.
		expect(await open()).toBeDisabled();
	});

	it("keeps the dialog open and shows why when approving is refused", async () => {
		decideMany.mockReturnValueOnce(
			errAsync({ code: "Forbidden", message: "You can't do that." })
		);
		await open();
		chooseHost();
		const grant = await waitFor(() => {
			const button = screen.getByRole("button", {
				name: /grant guest access/i,
			});
			expect(button).not.toBeDisabled();
			return button;
		});
		fireEvent.click(grant);
		// Ark's live announcer adds empty role="alert" regions of its own.
		expect(await screen.findByText("You can't do that.")).toHaveAttribute(
			"role",
			"alert"
		);
		expect(screen.getByRole("dialog")).toBeInTheDocument();
	});

	it("a retry after a partial approval skips the ones already approved", async () => {
		decideMany.mockImplementationOnce(
			(
				_ids: unknown,
				_decision: unknown,
				onChunkDone?: (ids: string[]) => void
			) => {
				onChunkDone?.(["applicant1"]);
				return errAsync({
					code: "Forbidden",
					message: "You can't do that.",
				});
			}
		);
		await open(["applicant1", "applicant2"] as Id<"people">[]);
		chooseHost();
		const grant = await waitFor(() => {
			const button = screen.getByRole("button", {
				name: /grant guest access/i,
			});
			expect(button).not.toBeDisabled();
			return button;
		});
		fireEvent.click(grant);
		await screen.findByText("You can't do that.");
		decideMany.mockClear();

		fireEvent.click(
			screen.getByRole("button", { name: /grant guest access/i })
		);
		await waitFor(() => {
			expect(decideMany).toHaveBeenCalledTimes(1);
		});
		expect(decideMany).toHaveBeenCalledWith(
			["applicant2"],
			expect.objectContaining({ kind: "guest", hostedById: "board1" }),
			expect.any(Function)
		);
	});
});
