// @vitest-environment happy-dom
import { Accordion } from "@j-os/design-system";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { ok } from "neverthrow";
import { afterEach, expect, test, vi } from "vitest";

import type { Doc } from "../../../convex/_generated/dataModel";

import { EventWebsiteSection } from "./EventWebsiteSection.tsx";

afterEach(cleanup);

const BASE = {
	_id: "event1",
	_creationTime: 0,
	name: "Open House",
	startsAt: Date.parse("2026-10-01T18:00:00Z"),
	endsAt: Date.parse("2026-10-01T20:00:00Z"),
	startsAtLocal: "2026-10-01T20:00:00+02:00[Europe/Zurich]",
	endsAtLocal: "2026-10-01T22:00:00+02:00[Europe/Zurich]",
	createdBy: "person1",
	createdAt: 0,
};

function renderSection(
	overrides: Partial<Doc<"events">>,
	isEditing: boolean,
	onPatch = vi.fn(() => Promise.resolve(ok(undefined)))
) {
	const event = { ...BASE, ...overrides } as Doc<"events">;
	render(() => (
		<Accordion.Root multiple value={["website"]}>
			<EventWebsiteSection
				event={() => event}
				isEditing={() => isEditing}
				onPatch={onPatch}
			/>
		</Accordion.Root>
	));
	return onPatch;
}

test("ticking the Show on website checkbox patches showOnWebsite", async () => {
	const onPatch = renderSection({ showOnWebsite: false }, true);
	const box = screen.getByRole("checkbox", { name: "Show on website" });
	expect(box).not.toBeChecked();
	fireEvent.click(box);
	await waitFor(() => {
		expect(onPatch).toHaveBeenCalledWith({ showOnWebsite: true }, "event1");
	});
});

test("an event shown on the website renders the checkbox checked", () => {
	renderSection({ showOnWebsite: true }, true);
	expect(
		screen.getByRole("checkbox", { name: "Show on website" })
	).toBeChecked();
});

test("read mode says Yes when shown", () => {
	renderSection({ showOnWebsite: true }, false);
	expect(screen.getByText("Yes")).toBeInTheDocument();
	expect(screen.queryByRole("checkbox")).toBeNull();
});

test("read mode says No when the flag is unset", () => {
	renderSection({}, false);
	expect(screen.getByText("No")).toBeInTheDocument();
});
