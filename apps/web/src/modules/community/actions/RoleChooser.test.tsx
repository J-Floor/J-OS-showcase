// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { ok, okAsync } from "neverthrow";
import { afterEach, expect, test, vi } from "vitest";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { RoleSection } from "../sheets/RoleSection.tsx";

import { ChangeRoleDialog } from "./ChangeRoleDialog.tsx";
import { RoleChooser } from "./RoleChooser.tsx";

afterEach(cleanup);

const { moveManyMock } = vi.hoisted(() => ({
	moveManyMock: vi.fn(() => okAsync(undefined)),
}));

vi.mock("./triage.ts", () => ({
	useTriage: () => ({ moveMany: moveManyMock }),
}));

function chooseCore() {
	// Ark renders the segment items as radio inputs; clicking one drives the
	// radio-group machine.
	const radio = screen
		.getAllByRole<HTMLInputElement>("radio")
		.find((candidate) => candidate.value === "core");
	if (!radio) throw new Error("no core option");
	fireEvent.click(radio);
}

function chooseRadio(value: string) {
	const radio = screen
		.getAllByRole<HTMLInputElement>("radio")
		.find((candidate) => candidate.value === value);
	if (!radio) throw new Error(`no ${value} option`);
	fireEvent.click(radio);
}

function typeInto(type: string, text: string) {
	const element = document.querySelector<HTMLElement>(
		`[data-part="segment"][data-editable][data-type="${type}"]`
	);
	if (!element) throw new Error(`segment "${type}" not found`);
	element.focus();
	for (const char of text) {
		fireEvent(
			element,
			new InputEvent("beforeinput", {
				data: char,
				inputType: "insertText",
				bubbles: true,
				cancelable: true,
			})
		);
	}
}

async function clickCommit() {
	await waitFor(() => {
		expect(
			screen.getByRole("button", { name: /change role/i })
		).not.toBeDisabled();
	});
	fireEvent.click(screen.getByRole("button", { name: /change role/i }));
}

test("RoleChooser.Commit stays disabled until a destination is chosen", () => {
	render(() => (
		<RoleChooser.Root states={["member.active"]} onMove={vi.fn()}>
			<RoleChooser.Commit />
		</RoleChooser.Root>
	));
	expect(screen.getByRole("button", { name: /change role/i })).toBeDisabled();
});

test("RoleChooser.Commit commits the chosen move, then calls onDone", async () => {
	const onMove = vi.fn(() => Promise.resolve(ok(undefined)));
	const onDone = vi.fn();
	render(() => (
		<RoleChooser.Root
			states={["member.active"]}
			onMove={onMove}
			onDone={onDone}
		>
			<RoleChooser.Commit />
		</RoleChooser.Root>
	));
	chooseCore();
	await clickCommit();
	await waitFor(() => {
		expect(onMove).toHaveBeenCalledWith({
			kind: "event",
			event: "GRANT_CORE",
		});
	});
	await waitFor(() => {
		expect(onDone).toHaveBeenCalledTimes(1);
	});
});

test("the dialog's Change role commits through RoleChooser.Commit", async () => {
	const onMove = vi.fn(() => Promise.resolve(ok(undefined)));
	render(() => (
		<ChangeRoleDialog
			open
			onOpenChange={() => {}}
			count={1}
			states={["member.active"]}
			onMove={onMove}
		/>
	));
	chooseCore();
	await clickCommit();
	await waitFor(() => {
		expect(onMove).toHaveBeenCalledWith({
			kind: "event",
			event: "GRANT_CORE",
		});
	});
});

test("the sheet's RoleSection commits through RoleChooser.Commit", async () => {
	moveManyMock.mockClear();
	render(() => (
		<RoleSection
			person={
				{
					_id: "p1",
					tier: "member",
					stage: "active",
				} as unknown as Doc<"people">
			}
		/>
	));
	chooseCore();
	await clickCommit();
	await waitFor(() => {
		expect(moveManyMock).toHaveBeenCalledExactlyOnceWith(["p1"], {
			type: "GRANT_CORE",
		});
	});
});

test("a chosen guest window date survives switching the choice away and back", async () => {
	render(() => (
		<RoleChooser.Root states={["guest.active"]} onMove={vi.fn()}>
			<RoleChooser.Commit />
		</RoleChooser.Root>
	));
	chooseRadio("guest_window");
	await waitFor(() => {
		expect(
			document.querySelector('[data-part="segment"][data-type="day"]')
		).not.toBeNull();
	});
	typeInto("day", "02");
	typeInto("month", "07");
	typeInto("year", "2028");
	const other = screen
		.getAllByRole<HTMLInputElement>("radio")
		.find((candidate) => candidate.value !== "guest_window");
	if (!other) throw new Error("no other option");
	fireEvent.click(other);
	chooseRadio("guest_window");
	await waitFor(() => {
		expect(
			document.querySelector('[data-part="segment"][data-type="year"]')
		).not.toBeNull();
	});
	expect(
		document.querySelector('[data-part="segment"][data-type="year"]')
			?.textContent
	).toBe("2028");
});
