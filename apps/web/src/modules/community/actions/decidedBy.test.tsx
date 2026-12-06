// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, test } from "vitest";

import type { PersonRow } from "../../../../convex/people.ts";
import { withRowDecisions } from "../../../../test-stubs/personRow.ts";
import { RowActionButton } from "../../../shared/actions/RowActions.tsx";
import type { ActionDescriptor } from "../../../shared/actions/shortcuts.ts";

import { decidedBy } from "./decidedBy.ts";

afterEach(() => {
	cleanup();
});

function row(tier: PersonRow["tier"], stage: PersonRow["stage"]): PersonRow {
	return {
		...withRowDecisions({ tier, stage }),
		_id: "p1",
		firstName: "Gus",
		lastName: "Guest",
	} as unknown as PersonRow;
}

const upgrade: ActionDescriptor<PersonRow> = {
	id: "member",
	label: "Upgrade to member",
	icon: "upgrade",
	hotkey: "M",
	...decidedBy("upgradeToMember"),
	run: () => {},
};

test("takes availability and the reason from the row", () => {
	expect(upgrade.can(row("guest", "expired"))).toBe(true);
	expect(upgrade.can(row("former", "active"))).toBe(false);
	expect(upgrade.disabledReason?.(row("former", "active"))).toBe(
		"Access has already ended"
	);
	expect(upgrade.disabledReason?.(row("guest", "active"))).toBeNull();
});

test("a refused action stays on screen, disabled, with the backend's reason", () => {
	render(() => (
		<RowActionButton action={upgrade} row={row("former", "active")} />
	));
	const button = screen.getByRole("button", { name: /Upgrade to member/ });
	expect(button).toBeDisabled();
	expect(button).toHaveAttribute(
		"aria-description",
		"Access has already ended"
	);
});
