// @vitest-environment happy-dom
import { JFloorProvider } from "@j-os/design-system";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@solidjs/testing-library";
import { ok } from "neverthrow";
import { afterEach, expect, test, vi } from "vitest";

const { rows, revokeMock } = vi.hoisted(() => ({
	rows: { value: [] as unknown[] },
	revokeMock: vi.fn(() => Promise.resolve(ok(null))),
}));

vi.mock("convex-solidjs", () => ({
	useQuery: () => ({ data: () => rows.value }),
	useMutation: () => ({ mutateAsync: revokeMock }),
}));
vi.mock("../../../convex/_generated/api", () => ({
	api: { cli: { sessions: { mine: "mine", revoke: "revoke" } } },
}));

import { ConfirmProvider } from "../../shared/confirm.tsx";
import { formatDateIn } from "../../shared/time.ts";

import { CliSessions } from "./CliSessions.tsx";

const LAST_USED = Date.UTC(2026, 11, 10, 9, 0);
const ENDS = Date.UTC(2027, 0, 9, 9, 0);

const SESSION = {
	sessionId: "session-a",
	hostname: "laptop.example.com",
	network: "Orange",
	country: "FR",
	lastUsedAt: LAST_USED,
	expiresAt: ENDS,
};

const NO_NETWORK = {
	sessionId: "session-b",
	hostname: "server.example.com",
	network: undefined,
	country: "DE",
	lastUsedAt: LAST_USED,
	expiresAt: ENDS,
};

afterEach(() => {
	cleanup();
	rows.value = [];
	revokeMock.mockClear();
});

function renderSessions() {
	render(() => (
		<JFloorProvider>
			<ConfirmProvider>
				<CliSessions open={() => true} />
			</ConfirmProvider>
		</JFloorProvider>
	));
}

test("each session row shows its host, place, last use and end", () => {
	rows.value = [SESSION];
	renderSessions();
	expect(screen.getByText("laptop.example.com")).toBeInTheDocument();
	expect(screen.getByText("Orange · France")).toBeInTheDocument();
	expect(
		screen.getByText(
			`last used ${formatDateIn(LAST_USED, "Europe/Zurich")}`
		)
	).toBeInTheDocument();
	expect(
		screen.getByText(`ends ${formatDateIn(ENDS, "Europe/Zurich")}`)
	).toBeInTheDocument();
});

test("a session without a network shows its country's name", () => {
	rows.value = [NO_NETWORK];
	renderSessions();
	expect(screen.getByText("Germany")).toBeInTheDocument();
});

test("the empty state tells the person how to sign a CLI in", () => {
	rows.value = [];
	renderSessions();
	expect(
		screen.getByText(
			"No CLI signed in. jfloor comes with the J-OS repo: in your clone, ask your coding agent to set up jfloor, or run bun install, then bun link in apps/cli. Then run jfloor login."
		)
	).toBeInTheDocument();
});

test("Revoke asks first, then calls the mutation for that session", async () => {
	rows.value = [SESSION];
	renderSessions();
	fireEvent.click(
		screen.getByRole("button", { name: "Revoke laptop.example.com" })
	);
	const dialog = await screen.findByRole("dialog");
	fireEvent.click(
		within(dialog).getByRole("button", { name: "End session" })
	);
	await waitFor(() => {
		expect(revokeMock).toHaveBeenCalledWith({ sessionId: "session-a" });
	});
});

test("cancelling the confirmation revokes nothing", async () => {
	rows.value = [SESSION];
	renderSessions();
	fireEvent.click(
		screen.getByRole("button", { name: "Revoke laptop.example.com" })
	);
	const dialog = await screen.findByRole("dialog");
	fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
	await waitFor(() => {
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});
	expect(revokeMock).not.toHaveBeenCalled();
});

test("a failed revoke shows the error on that row, and the next attempt clears it", async () => {
	rows.value = [SESSION];
	revokeMock.mockRejectedValueOnce(new Error("network down"));
	renderSessions();
	fireEvent.click(
		screen.getByRole("button", { name: "Revoke laptop.example.com" })
	);
	const dialog = await screen.findByRole("dialog");
	fireEvent.click(
		within(dialog).getByRole("button", { name: "End session" })
	);
	expect(
		await screen.findByText("Could not end this session. Try again.")
	).toBeInTheDocument();

	fireEvent.click(
		screen.getByRole("button", { name: "Revoke laptop.example.com" })
	);
	const again = await screen.findByRole("dialog");
	fireEvent.click(within(again).getByRole("button", { name: "Cancel" }));
	await waitFor(() => {
		expect(
			screen.queryByText("Could not end this session. Try again.")
		).not.toBeInTheDocument();
	});
});
