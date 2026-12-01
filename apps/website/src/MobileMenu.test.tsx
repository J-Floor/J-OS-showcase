import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { MobileMenu } from "./MobileMenu.tsx";
import { stubViewport } from "./stubViewport.ts";

const links = [
	{ href: "/#community", label: "Community" },
	{ href: "/#events", label: "Events" },
	{ href: "/contact", label: "Contact" },
];
let setPhone: (isPhone: boolean) => void;

beforeEach(() => {
	setPhone = stubViewport(true);
	// jsdom has no modal dialog.
	HTMLDialogElement.prototype.showModal = function () {
		this.open = true;
	};
	HTMLDialogElement.prototype.close = function () {
		this.open = false;
		this.dispatchEvent(new Event("close"));
	};
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function open() {
	render(() => <MobileMenu links={links} apply="https://example.com/join" />);
	const trigger = screen.getByRole("button", { name: "Open menu" });
	fireEvent.click(trigger);
	return { trigger, dialog: screen.getByRole("dialog") };
}

it("opens with every destination", () => {
	const { trigger } = open();
	expect(trigger.getAttribute("aria-expanded")).toBe("true");
	expect(
		screen.getAllByRole("link").map((link) => link.getAttribute("href"))
	).toEqual([
		"/#community",
		"/#events",
		"/contact",
		"https://example.com/join",
	]);
});
it("closes from the close button", () => {
	const { trigger, dialog } = open();
	fireEvent.click(screen.getByRole("button", { name: "Close menu" }));
	expect(dialog.hasAttribute("open")).toBe(false);
	expect(trigger.getAttribute("aria-expanded")).toBe("false");
});
it("stays open until the closing animation of the X or Escape ends", async () => {
	const { trigger, dialog } = open();
	for (const dismiss of [
		() =>
			fireEvent.click(screen.getByRole("button", { name: "Close menu" })),
		() => fireEvent(dialog, new Event("cancel", { cancelable: true })),
	]) {
		let finish!: () => void;
		const finished = new Promise<void>((resolve) => {
			finish = resolve;
		});
		dialog.getAnimations = () => [{ finished } as unknown as Animation];
		dismiss();
		expect(dialog.hasAttribute("data-closing")).toBe(true);
		expect(dialog.hasAttribute("open")).toBe(true);
		finish();
		await vi.waitFor(() => {
			expect(dialog.hasAttribute("open")).toBe(false);
		});
		expect(dialog.hasAttribute("data-closing")).toBe(false);
		fireEvent.click(trigger);
	}
});
it("closes when a destination is chosen", () => {
	const { dialog } = open();
	fireEvent.click(screen.getByRole("link", { name: "Community" }));
	expect(dialog.hasAttribute("open")).toBe(false);
});
it("closes when the viewport grows past phone width or the page is restored", () => {
	const { dialog, trigger } = open();
	setPhone(false);
	expect(dialog.hasAttribute("open")).toBe(false);
	fireEvent.click(trigger);
	fireEvent(window, new Event("pageshow"));
	expect(dialog.hasAttribute("open")).toBe(false);
});
