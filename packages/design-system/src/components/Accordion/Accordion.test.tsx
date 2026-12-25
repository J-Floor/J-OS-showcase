import { readFileSync } from "node:fs";

import { fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { LANDING } from "../../utils/landing.ts";
import { TOOLTIP_OPEN_DELAY_MS } from "../Tooltip/Tooltip.tsx";

import { Accordion } from "./Accordion.tsx";

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

function Sections(props: { disabled?: boolean }) {
	return (
		<Accordion.Root defaultValue={["one"]}>
			<Accordion.Item value="one">
				<Accordion.ItemTitle>
					One
					<Accordion.ItemSubtitle>
						First section
					</Accordion.ItemSubtitle>
				</Accordion.ItemTitle>
				<Accordion.ItemContent>Body one</Accordion.ItemContent>
			</Accordion.Item>
			<Accordion.Item
				value="two"
				disabled={props.disabled}
				disabledReason="Not yet"
			>
				<Accordion.ItemTitle>Two</Accordion.ItemTitle>
				<Accordion.ItemContent>Body two</Accordion.ItemContent>
			</Accordion.Item>
		</Accordion.Root>
	);
}

function trigger(name: RegExp): HTMLElement {
	return screen.getByRole("button", { name });
}

/** zag's accordion acts on a click only once its trigger has focus, as in a
 *  browser, where the press focuses the button first. */
async function press(element: HTMLElement): Promise<void> {
	element.focus();
	fireEvent.click(element);
	await vi.advanceTimersByTimeAsync(0);
}

test("a header-only item drops aria-controls, which would point at no content", () => {
	render(() => (
		<Accordion.Root defaultValue={["solo"]}>
			<Accordion.Item value="solo">
				<Accordion.ItemTitle headerOnly>Solo</Accordion.ItemTitle>
			</Accordion.Item>
			<Accordion.Item value="full">
				<Accordion.ItemTitle>Full</Accordion.ItemTitle>
				<Accordion.ItemContent>Body full</Accordion.ItemContent>
			</Accordion.Item>
		</Accordion.Root>
	));
	expect(trigger(/Solo/)).toHaveAttribute("aria-expanded", "true");
	expect(trigger(/Solo/)).not.toHaveAttribute("aria-controls");
	expect(trigger(/Full/)).toHaveAttribute("aria-controls");
});

test("an open section collapses again by default (collapsible)", async () => {
	render(() => <Sections />);
	const one = trigger(/One/);
	expect(one).toHaveAttribute("aria-expanded", "true");
	await press(one);
	expect(one).toHaveAttribute("aria-expanded", "false");
});

test("disabled reaches the Ark item, so the section cannot expand", async () => {
	render(() => <Sections disabled />);
	const two = trigger(/Two/);
	expect(two).toBeDisabled();
	await press(two);
	expect(two).toHaveAttribute("aria-expanded", "false");
});

test("the tooltip says Collapse on an open section and Expand on a shut one", async () => {
	render(() => <Sections />);
	fireEvent.pointerMove(trigger(/One/));
	await vi.advanceTimersByTimeAsync(TOOLTIP_OPEN_DELAY_MS);
	expect(screen.getByRole("tooltip")).toHaveTextContent("Collapse");
	await press(trigger(/One/));
	expect(screen.getByRole("tooltip")).toHaveTextContent("Expand");
});

test("a subtitle sits inside the trigger, under the title", () => {
	render(() => <Sections />);
	const subtitle = screen.getByText("First section");
	expect(trigger(/One/)).toContainElement(subtitle);
	expect(trigger(/One/)).toHaveAccessibleName(/One\s*First section/);
});

test("the trigger is not inside the clipping content box", () => {
	render(() => <Sections />);
	const content = screen.getByText("Body one");
	expect(content).not.toContainElement(trigger(/One/));
});

/** The top-level rule `selector` from the module's source. */
function rule(selector: string): string {
	const styles = readFileSync(
		`${import.meta.dirname}/Accordion.module.scss`,
		"utf8"
	);
	const start = styles.indexOf(`\n${selector} {`);
	return styles.slice(start, styles.indexOf("\n}\n", start));
}

test("the root adds no gap: each header's 16px top border spaces the sections, as a table's group rows do", () => {
	expect(rule(".accordions")).toMatch(/display: flex;/);
	expect(rule(".accordions")).toMatch(/flex-direction: column;/);
	expect(rule(".accordions")).toMatch(/gap: 0;/);
	expect(rule(".itemHeader")).toContain("@include groupHeader.bar;");
});

test("the trigger's focus ring is not clipped by the item", () => {
	// The ring is inset, inside the trigger's own box, and the item does not
	// clip; only the content clips, for its slide animation.
	expect(rule(".item")).not.toContain("overflow");
	expect(rule(".itemTrigger")).toMatch(
		/&:focus-visible \{[^}]*outline-offset: calc\(-1 \*/
	);
	expect(rule(".itemContent")).toContain("overflow: hidden");
});

test("a title's other element children stay inline with its text; only the subtitle takes its own line", () => {
	// A flex column on the title stacked every element child, so a count
	// inside a title broke onto lines of its own.
	expect(rule(".itemTitle")).not.toMatch(/display|flex/);
	expect(rule(".itemSubtitle")).toContain("display: block;");
	render(() => (
		<Accordion.Root>
			<Accordion.Item value="one">
				<Accordion.ItemTitle>
					Items (<span>3</span>)
				</Accordion.ItemTitle>
				<Accordion.ItemContent>Body</Accordion.ItemContent>
			</Accordion.Item>
		</Accordion.Root>
	));
	const count = screen.getByText("3");
	// The span sits directly in the title, next to its text: no wrapper.
	expect(count.parentElement?.textContent.replaceAll(/\s+/g, "")).toBe(
		"Items(3)"
	);
});

test("an ItemAction shows beside the trigger, outside the trigger button", () => {
	render(() => (
		<Accordion.Root>
			<Accordion.Item value="one">
				<Accordion.ItemTitle>
					Log
					<Accordion.ItemAction>
						<a href="/log">Open all logs</a>
					</Accordion.ItemAction>
				</Accordion.ItemTitle>
				<Accordion.ItemContent>Body</Accordion.ItemContent>
			</Accordion.Item>
		</Accordion.Root>
	));
	const link = screen.getByRole("link", { name: "Open all logs" });
	const trigger = screen.getByRole("button", { name: /Log/ });
	expect(trigger.contains(link)).toBe(false);
	expect(trigger.textContent).not.toContain("Open all logs");
});

test("a heading title makes the header row that heading, with the trigger button inside it", () => {
	render(() => (
		<Accordion.Root>
			<Accordion.Item value="one">
				<Accordion.ItemTitle heading={3}>Monday</Accordion.ItemTitle>
				<Accordion.ItemContent>Body</Accordion.ItemContent>
			</Accordion.Item>
		</Accordion.Root>
	));
	const heading = screen.getByRole("heading", { level: 3, name: /Monday/ });
	expect(heading).toContainElement(trigger(/Monday/));
});

test("a title without a heading level is no heading", () => {
	render(() => (
		<Accordion.Root>
			<Accordion.Item value="one">
				<Accordion.ItemTitle>Plain</Accordion.ItemTitle>
				<Accordion.ItemContent>Body</Accordion.ItemContent>
			</Accordion.Item>
		</Accordion.Root>
	));
	expect(screen.queryByRole("heading")).not.toBeInTheDocument();
	expect(trigger(/Plain/)).toBeInTheDocument();
});

test("a heading holds only the trigger, so its name is the trigger's; the ItemAction sits beside it", () => {
	render(() => (
		<Accordion.Root>
			<Accordion.Item value="one">
				<Accordion.ItemTitle heading={2}>
					Log
					<Accordion.ItemAction>
						<a href="/log">Open all logs</a>
					</Accordion.ItemAction>
				</Accordion.ItemTitle>
				<Accordion.ItemContent>Body</Accordion.ItemContent>
			</Accordion.Item>
		</Accordion.Root>
	));
	const heading = screen.getByRole("heading", { level: 2 });
	const link = screen.getByRole("link", { name: "Open all logs" });
	expect(heading).toContainElement(trigger(/Log/));
	expect(heading).not.toContainElement(link);
	expect(heading.textContent).toBe(trigger(/Log/).textContent);
	expect(heading).not.toHaveTextContent("Open all logs");
});

test("each item's header row carries the header landing mark", () => {
	render(() => <Sections />);
	const headers = document.querySelectorAll(`[${LANDING}="header"]`);
	expect(headers).toHaveLength(2);
	expect(headers[1]).toContainElement(
		screen.getByRole("button", { name: /Two/ })
	);
});
