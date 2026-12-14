// @vitest-environment happy-dom
import { cleanup, render } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import type { PersonStatus } from "../../../../convex/lib/derive.ts";

import { StatusSection } from "./StatusSection.tsx";

vi.mock("convex-solidjs", () => ({
	useMutation: () => ({ mutateAsync: vi.fn() }),
	useQuery: () => ({ data: () => [] }),
}));

vi.mock("../actions/triage.ts", () => ({
	useTriage: () => ({ extendWindow: vi.fn() }),
}));

vi.mock("../../../shared/confirm.tsx", () => ({
	useConfirm: () => vi.fn(),
}));

afterEach(() => {
	cleanup();
});

const DEC_31 = Date.UTC(2026, 11, 31, 9, 0, 0);

/** A guest's row, as the sheet's query pushes it: a new object each push, the same person. */
function guestOf(): Doc<"people"> {
	return {
		_id: "people_guest" as Id<"people">,
		_creationTime: 0,
		email: "guest@example.com",
		firstName: "Jonas",
		lastName: "Example",
		tier: "guest",
		stage: "active",
		stageSince: 0,
		verifiedAt: 0,
		accessUntil: DEC_31,
	} as unknown as Doc<"people">;
}

const status = {
	tier: "guest",
	stage: "active",
	tone: "neutral",
	flags: [],
	facts: [{ id: "access_until", at: DEC_31 }],
	boardTasks: [],
} as unknown as PersonStatus;

describe("StatusSection: a person push", () => {
	test("keeps the same access control element, so a half-typed date is not remounted", () => {
		const [person, setPerson] = createSignal(guestOf());
		const { container } = render(() => (
			<StatusSection status={status} person={person()} editing />
		));
		const control = container.querySelector("input");
		expect(control).not.toBeNull();
		setPerson(guestOf());
		expect(container.querySelector("input")).toBe(control);
	});
});
