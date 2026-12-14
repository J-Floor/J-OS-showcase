import { render, screen } from "@solidjs/testing-library";
import { expect, test } from "vitest";

import { InlineCode } from "./InlineCode.tsx";

test("renders a CODE element with its children", () => {
	render(() => <InlineCode>bun run lint</InlineCode>);
	const code = screen.getByText("bun run lint");
	expect(code.tagName).toBe("CODE");
});

test("applies the mono module class and keeps the caller's class", () => {
	render(() => <InlineCode class="extra">jfloor login</InlineCode>);
	const code = screen.getByText("jfloor login");
	expect(code.className).toMatch(/inlineCode/);
	expect(code.classList.contains("extra")).toBe(true);
});
