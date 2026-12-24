import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, test } from "vitest";

import { Letterhead } from "./Letterhead.tsx";

afterEach(cleanup);

test("the title is a paragraph by default", () => {
	render(() => (
		<Letterhead.Root>
			<Letterhead.Title>Visitor pass</Letterhead.Title>
		</Letterhead.Root>
	));
	expect(screen.getByText("Visitor pass").tagName).toBe("P");
});

test("the title keeps the element given through asChild", () => {
	render(() => (
		<Letterhead.Root>
			<Letterhead.Title asChild={(props) => <h1 {...props()} />}>
				Application
			</Letterhead.Title>
		</Letterhead.Root>
	));
	expect(
		screen.getByRole("heading", { level: 1, name: "Application" })
	).toBeInTheDocument();
});

test("the aside is optional", () => {
	const { container } = render(() => (
		<Letterhead.Root>
			<Letterhead.Title>Visitor pass</Letterhead.Title>
		</Letterhead.Root>
	));
	expect(container.querySelector('[data-part="aside"]')).toBeNull();
});

test("the aside renders after the title when given", () => {
	render(() => (
		<Letterhead.Root>
			<Letterhead.Title>Visitor pass</Letterhead.Title>
			<Letterhead.Aside>24 December 2026</Letterhead.Aside>
		</Letterhead.Root>
	));
	expect(screen.getByText("24 December 2026").tagName).toBe("SPAN");
});

test("the caller's class and attributes reach each part", () => {
	const { container } = render(() => (
		<Letterhead.Root class="root-class" data-owner="root">
			<Letterhead.Title class="title-class" data-owner="title">
				Visitor pass
			</Letterhead.Title>
			<Letterhead.Aside class="aside-class" data-owner="aside">
				Today
			</Letterhead.Aside>
		</Letterhead.Root>
	));
	const root = container.querySelector('[data-part="root"]');
	const title = screen.getByText("Visitor pass");
	const aside = screen.getByText("Today");
	expect(root).toHaveClass("root-class");
	expect(root).toHaveAttribute("data-owner", "root");
	expect(title).toHaveClass("title-class");
	expect(title).toHaveAttribute("data-owner", "title");
	expect(aside).toHaveClass("aside-class");
	expect(aside).toHaveAttribute("data-owner", "aside");
});

test("the logo is drawn in the root and hidden from screen readers", () => {
	const { container } = render(() => (
		<Letterhead.Root>
			<Letterhead.Title>Visitor pass</Letterhead.Title>
		</Letterhead.Root>
	));
	const root = container.querySelector('[data-part="root"]');
	expect(container.querySelectorAll("[data-logo-part]")).toHaveLength(2);
	expect(root?.firstElementChild).toHaveAttribute("aria-hidden", "true");
	expect(screen.queryAllByRole("img", { hidden: true })).toHaveLength(0);
});
