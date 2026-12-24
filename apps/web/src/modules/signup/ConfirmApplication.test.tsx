// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

afterEach(cleanup);

const mutateAsync = vi.fn();
vi.mock("convex-solidjs", () => ({
	useAction: () => ({ mutateAsync }),
}));
vi.mock("@solidjs/router", () => ({
	useSearchParams: () => [{ token: "tok" }],
}));

import { ConfirmApplication } from "./ConfirmApplication.tsx";

beforeEach(() => {
	mutateAsync.mockReset();
	mutateAsync.mockResolvedValue({ status: "verified" });
});

function postmark() {
	return screen.queryByRole("img", { name: "Postmarked" });
}

test("confirms on mount and shows success", async () => {
	render(() => <ConfirmApplication />);
	await vi.waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith({ token: "tok" });
	});
	expect(
		await screen.findByText(/application confirmed/i)
	).toBeInTheDocument();
});

test("a confirmed application is postmarked on its envelope", async () => {
	render(() => <ConfirmApplication />);
	expect(
		await screen.findByText(/application confirmed/i)
	).toBeInTheDocument();
	expect(postmark()).toBeInTheDocument();
});

test("a link confirmed just now postmarks the envelope with today's date", async () => {
	render(() => <ConfirmApplication />);
	expect(
		await screen.findByText(/application confirmed/i)
	).toBeInTheDocument();
	const today = new Date().toLocaleDateString("en-GB", {
		day: "2-digit",
		month: "2-digit",
		year: "2-digit",
	});
	expect(postmark()?.querySelector("text")?.textContent).toBe(today);
});

test("an application already confirmed is postmarked without a date", async () => {
	mutateAsync.mockResolvedValueOnce({ status: "already" });
	render(() => <ConfirmApplication />);
	expect(
		await screen.findByText(/application confirmed/i)
	).toBeInTheDocument();
	expect(postmark()).toBeInTheDocument();
	expect(postmark()?.querySelector("text")).toBeNull();
});

test("while the link is being checked, the envelope has no postmark", () => {
	mutateAsync.mockReturnValueOnce(new Promise(() => {}));
	render(() => <ConfirmApplication />);
	expect(
		screen.getByText("Confirming your application…")
	).toBeInTheDocument();
	expect(postmark()).not.toBeInTheDocument();
});

test("an expired link says so, with no postmark", async () => {
	mutateAsync.mockResolvedValueOnce({ status: "expired" });
	render(() => <ConfirmApplication />);
	expect(
		await screen.findByText("This link has expired")
	).toBeInTheDocument();
	expect(
		screen.getByText("Re-submit the form to get a fresh confirmation link.")
	).toBeInTheDocument();
	expect(postmark()).not.toBeInTheDocument();
});

test("an invalid link says so, with no postmark", async () => {
	mutateAsync.mockRejectedValueOnce(new Error("no such token"));
	render(() => <ConfirmApplication />);
	expect(
		await screen.findByText("This link isn't valid")
	).toBeInTheDocument();
	expect(
		screen.getByText("Re-submit the form to get a new confirmation link.")
	).toBeInTheDocument();
	expect(postmark()).not.toBeInTheDocument();
});

test("the copy for each state sits in one live region", async () => {
	mutateAsync.mockResolvedValueOnce({ status: "expired" });
	render(() => <ConfirmApplication />);
	const heading = await screen.findByText("This link has expired");
	expect(heading.closest('[role="status"]')).toHaveAttribute(
		"aria-live",
		"polite"
	);
});
