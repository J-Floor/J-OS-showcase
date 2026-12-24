// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import type { JSX } from "solid-js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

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
});

type ConfirmResult = {
	status: "verified" | "already" | "expired" | "invalid" | "ended";
	wifi?: { ssid: string; password: string };
	who?: { firstName: string; lastName: string; email: string };
};

const mutateAsync = vi.fn<(args: { token: string }) => Promise<ConfirmResult>>(
	() =>
		Promise.resolve({
			status: "verified",
			wifi: { ssid: "J floor", password: "test-wifi-password" },
			who: {
				firstName: "Ada",
				lastName: "Lovelace",
				email: "ada@example.com",
			},
		})
);
const navigate = vi.fn();
vi.mock("convex-solidjs", () => ({
	useAction: () => ({ mutateAsync }),
}));
vi.mock("@solidjs/router", () => ({
	useSearchParams: () => [{ token: "tok" }],
	// The router's link: a button here, so a click shows what it navigates with.
	A: (props: { href: string; state?: object; children: JSX.Element }) => (
		<button
			type="button"
			onClick={() => {
				navigate(props.href, { state: props.state });
			}}
		>
			{props.children}
		</button>
	),
}));

import { VisitorConfirm } from "./VisitorConfirm.tsx";

function stubClipboard() {
	const writeText = vi.fn(() => Promise.resolve());
	Object.defineProperty(navigator, "clipboard", {
		value: { writeText },
		configurable: true,
	});
	return writeText;
}

test("shows the guest's name on the badge with the Wi-Fi and a copy band", async () => {
	render(() => <VisitorConfirm />);
	await vi.waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith({ token: "tok" });
	});
	expect(
		await screen.findByRole("heading", { name: "Ada Lovelace" })
	).toBeInTheDocument();
	expect(screen.getByText("Visitor")).toBeInTheDocument();
	expect(screen.getByText("J floor")).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: "Copy password" })
	).toBeInTheDocument();
	expect(document.body.innerHTML).not.toContain("test-wifi-password");
});

test("copies the password and says Copied, without showing it", async () => {
	const writeText = stubClipboard();
	render(() => <VisitorConfirm />);
	fireEvent.click(
		await screen.findByRole("button", { name: "Copy password" })
	);
	expect(writeText).toHaveBeenCalledWith("test-wifi-password");
	expect(
		await screen.findByRole("button", { name: "Copied" })
	).toBeInTheDocument();
	expect(screen.getByRole("status")).toHaveTextContent("Copied");
	expect(document.body.innerHTML).not.toContain("test-wifi-password");
});

test("the badge is the same node from checking to the result", async () => {
	render(() => <VisitorConfirm />);
	const side = document.querySelector("[class*=side]");
	expect(screen.getByText("Confirming…")).toBeInTheDocument();
	await screen.findByRole("heading", { name: "Ada Lovelace" });
	expect(document.querySelector("[class*=side]")).toBe(side);
});

test("shows the expired message on the badge and no Wi-Fi", async () => {
	mutateAsync.mockResolvedValueOnce({ status: "expired" });
	render(() => <VisitorConfirm />);
	expect(
		await screen.findByRole("heading", { name: /this link has expired/i })
	).toBeInTheDocument();
	expect(screen.queryByText("J floor")).not.toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: /copy password/i })
	).not.toBeInTheDocument();
});

test("shows an Apply to J floor button that navigates to sign-up with the visitor's details", async () => {
	render(() => <VisitorConfirm />);
	const button = await screen.findByRole("button", {
		name: /apply to j floor/i,
	});
	fireEvent.click(button);
	expect(navigate).toHaveBeenCalledWith("/sign-up", {
		state: {
			firstName: "Ada",
			lastName: "Lovelace",
			email: "ada@example.com",
		},
	});
});

test("shows You're in and no Apply button when the action returns no who", async () => {
	mutateAsync.mockResolvedValueOnce({
		status: "verified",
		wifi: { ssid: "J floor", password: "test-wifi-password" },
	});
	render(() => <VisitorConfirm />);
	await screen.findByRole("heading", { name: /you're in/i });
	expect(
		screen.queryByRole("button", { name: /apply to j floor/i })
	).not.toBeInTheDocument();
});

test("shows an ended message and no Wi-Fi when the event has ended", async () => {
	mutateAsync.mockResolvedValueOnce({ status: "ended" });
	render(() => <VisitorConfirm />);
	expect(
		await screen.findByRole("heading", { name: /this event has ended/i })
	).toBeInTheDocument();
	expect(
		screen.getByText(/wi-fi link is no longer active/i)
	).toBeInTheDocument();
	expect(screen.queryByText("J floor")).not.toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: /apply to j floor/i })
	).not.toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: /copy password/i })
	).not.toBeInTheDocument();
});

test("a verified visitor with no Wi-Fi sees the name and Apply, with no panel, band or sentence", async () => {
	mutateAsync.mockResolvedValueOnce({
		status: "verified",
		who: {
			firstName: "Ada",
			lastName: "Lovelace",
			email: "ada@example.com",
		},
	});
	render(() => <VisitorConfirm />);
	expect(
		await screen.findByRole("heading", { name: "Ada Lovelace" })
	).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: /apply to j floor/i })
	).toBeInTheDocument();
	expect(screen.queryByText("Network")).not.toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: "Copy password" })
	).not.toBeInTheDocument();
	expect(
		screen.queryByText(/copy the password on this phone/i)
	).not.toBeInTheDocument();
});
