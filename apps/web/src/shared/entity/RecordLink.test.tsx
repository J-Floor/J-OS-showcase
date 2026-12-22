// @vitest-environment happy-dom
import { HOVER_INTENT_MS, MORPH_OF } from "@j-os/design-system";
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import { OpenLinkContext } from "./openLink.tsx";
import { RecordLink } from "./RecordLink.tsx";

const HREF = "/community?person=person1";
const open = vi.fn();
const warm = vi.fn();
const onRowClick = vi.fn();

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
	vi.useRealTimers();
});

function renderLink(): HTMLElement {
	render(() => (
		<OpenLinkContext.Provider value={{ open, warm }}>
			<div onClick={onRowClick}>
				<RecordLink href={HREF} morphOf="person1">
					Ada
				</RecordLink>
			</div>
		</OpenLinkContext.Provider>
	));
	return screen.getByRole("link", { name: "Ada" });
}

test("a click opens the record, not the row the link stands in", () => {
	const link = renderLink();
	expect(link).toHaveAttribute("href", HREF);
	expect(link).toHaveAttribute(MORPH_OF, "person1");
	const wasFollowed = fireEvent.click(link);
	expect(open).toHaveBeenCalledExactlyOnceWith(HREF);
	expect(wasFollowed).toBe(false);
	expect(onRowClick).not.toHaveBeenCalled();
});

test("a click for a new tab is left to the browser", () => {
	const link = renderLink();
	const wasFollowed = fireEvent.click(link, { ctrlKey: true });
	expect(wasFollowed).toBe(true);
	expect(open).not.toHaveBeenCalled();
});

test("the record's peek loads on a press, and once the pointer rests on the link", () => {
	vi.useFakeTimers();
	const link = renderLink();
	fireEvent.pointerEnter(link, { pointerType: "mouse" });
	expect(warm).not.toHaveBeenCalled();
	vi.advanceTimersByTime(HOVER_INTENT_MS);
	expect(warm).toHaveBeenCalledExactlyOnceWith(HREF);
	fireEvent.pointerDown(link, { pointerType: "touch" });
	expect(warm).toHaveBeenCalledTimes(2);
});
