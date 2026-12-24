// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

type ConfirmResult = {
	status: "verified" | "expired" | "invalid" | "ended";
	wifi?: { ssid: string; password: string };
};

const { mutateAsync, searchParams } = vi.hoisted(() => {
	const initial: Record<string, string> = { token: "tok" };
	return {
		mutateAsync: vi.fn<(args: { token: string }) => Promise<ConfirmResult>>(
			() =>
				Promise.resolve({
					status: "verified",
					wifi: { ssid: "J floor", password: "test-wifi-password" },
				})
		),
		searchParams: { current: initial },
	};
});
vi.mock("convex-solidjs", () => ({
	useAction: () => ({ mutateAsync }),
}));
vi.mock("@solidjs/router", () => ({
	useSearchParams: () => [searchParams.current],
}));

import { EventInviteConfirm } from "./EventInviteConfirm.tsx";

beforeEach(() => {
	vi.stubGlobal("matchMedia", () => ({
		matches: true,
		addEventListener: () => null,
		removeEventListener: () => null,
	}));
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	searchParams.current = { token: "tok" };
	mutateAsync.mockClear();
});

function stubClipboard() {
	const writeText = vi.fn(() => Promise.resolve());
	Object.defineProperty(navigator, "clipboard", {
		value: { writeText },
		configurable: true,
	});
	return writeText;
}

test("confirms on mount and shows the badge with the Wi-Fi and a copy band", async () => {
	render(() => <EventInviteConfirm />);
	await vi.waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith({ token: "tok" });
	});
	expect(
		await screen.findByRole("heading", { name: /you're in/i })
	).toBeInTheDocument();
	expect(screen.getByText("J floor")).toBeInTheDocument();
	expect(document.body.innerHTML).not.toContain("test-wifi-password");
	expect(
		screen.getByRole("button", { name: "Copy password" })
	).toBeInTheDocument();
	expect(
		screen.getByRole("link", { name: /open the space page/i })
	).toHaveAttribute("href", "/space");
});

test("copies the password without showing it", async () => {
	const writeText = stubClipboard();
	render(() => <EventInviteConfirm />);
	fireEvent.click(
		await screen.findByRole("button", { name: "Copy password" })
	);
	expect(writeText).toHaveBeenCalledWith("test-wifi-password");
	expect(
		await screen.findByRole("button", { name: "Copied" })
	).toBeInTheDocument();
	expect(document.body.innerHTML).not.toContain("test-wifi-password");
});

test("shows the expired message on the badge and no Wi-Fi", async () => {
	mutateAsync.mockResolvedValueOnce({ status: "expired" });
	render(() => <EventInviteConfirm />);
	expect(
		await screen.findByText(/this link has expired/i)
	).toBeInTheDocument();
	expect(screen.queryByText("J floor")).not.toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: /copy password/i })
	).not.toBeInTheDocument();
	expect(
		screen.queryByRole("link", { name: /open the space page/i })
	).not.toBeInTheDocument();
});

test("shows the invalid message when the action rejects", async () => {
	mutateAsync.mockRejectedValueOnce(new Error("nope"));
	render(() => <EventInviteConfirm />);
	expect(
		await screen.findByText(/this link isn't valid/i)
	).toBeInTheDocument();
	expect(screen.queryByText("J floor")).not.toBeInTheDocument();
});

test("shows invalid without calling the action when there is no token param", async () => {
	searchParams.current = {};
	render(() => <EventInviteConfirm />);
	expect(
		await screen.findByText(/this link isn't valid/i)
	).toBeInTheDocument();
	expect(mutateAsync).not.toHaveBeenCalled();
});

test("shows an ended message and no Wi-Fi when the event has ended", async () => {
	mutateAsync.mockResolvedValueOnce({ status: "ended" });
	render(() => <EventInviteConfirm />);
	expect(
		await screen.findByRole("heading", { name: /this event has ended/i })
	).toBeInTheDocument();
	expect(
		screen.getByText(/wi-fi link is no longer active/i)
	).toBeInTheDocument();
	expect(screen.queryByText("J floor")).not.toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: /copy password/i })
	).not.toBeInTheDocument();
});
