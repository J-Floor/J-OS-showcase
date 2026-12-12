// @vitest-environment happy-dom
import { render } from "@solidjs/testing-library";
import { createMemo, createRoot, createSignal } from "solid-js";
import { expect, test } from "vitest";

import {
	AbilityProvider,
	defineAbilityFor,
	sentenceFor,
	someoneIn,
	useCan,
} from "./ability.tsx";

test("board can manage Tasks; member cannot view", () => {
	expect(someoneIn("board").can("manage").the("Tasks")).toBe(true);
	expect(someoneIn("admin").can("manage").the("Tasks")).toBe(true);
	expect(someoneIn("member").can("view").the("Tasks")).toBe(false);
	expect(someoneIn("guest").can("view").the("Tasks")).toBe(false);
});

test("members and guests can view Community (read-only) but not manage it", () => {
	for (const role of ["member", "core", "guest"] as const) {
		expect(someoneIn(role).can("view").the("Community")).toBe(true);
		// Triage tabs stay board-only.
		expect(someoneIn(role).can("view").the("Applications")).toBe(false);
		expect(someoneIn(role).can("manage").the("Community")).toBe(false);
	}
	// A prospect (no access, reads as role "none") still can't view it.
	expect(someoneIn("none").can("view").the("Community")).toBe(false);
});

test("board can create/manage Events; member and guest can only view", () => {
	expect(someoneIn("board").can("create").the("Events")).toBe(true);
	expect(someoneIn("admin").can("create").the("Events")).toBe(true);
	expect(someoneIn("board").can("manage").the("Events")).toBe(true);
	expect(someoneIn("member").can("create").the("Events")).toBe(false);
	expect(someoneIn("guest").can("create").the("Events")).toBe(false);
	expect(someoneIn("member").can("view").the("Events")).toBe(true);
	expect(someoneIn("guest").can("view").the("Events")).toBe(true);
});

test("board can manage Space; member cannot", () => {
	expect(someoneIn("board").can("manage").the("Space")).toBe(true);
	expect(someoneIn("admin").can("manage").the("Space")).toBe(true);
	expect(someoneIn("member").can("manage").the("Space")).toBe(false);
});

test("board can view Inventory; member, guest, and core cannot", () => {
	expect(someoneIn("board").can("view").the("Inventory")).toBe(true);
	expect(someoneIn("admin").can("manage").the("Inventory")).toBe(true);
	expect(someoneIn("member").can("view").the("Inventory")).toBe(false);
	expect(someoneIn("guest").can("view").the("Inventory")).toBe(false);
	expect(someoneIn("core").can("view").the("Inventory")).toBe(false);
});

test("lets only board level view Analytics", () => {
	expect(someoneIn("board").can("view").the("Analytics")).toBe(true);
	expect(someoneIn("admin").can("view").the("Analytics")).toBe(true);
	for (const role of ["member", "core", "staff", "guest"] as const)
		expect(someoneIn(role).can("view").the("Analytics")).toBe(false);
});

test("staff sees Space and Community, nothing else", () => {
	const { can } = someoneIn("staff");
	expect(can("view").the("Space")).toBe(true);
	expect(can("view").the("Community")).toBe(true);
	expect(can("view").the("SpaceInfo")).toBe(false);
	expect(can("view").the("Events")).toBe(false);
	expect(can("view").the("Notifications")).toBe(false);
	expect(can("view").the("Tasks")).toBe(false);
	expect(can("view").the("Applications")).toBe(false);
});

test("members still see the space info", () => {
	expect(someoneIn("member").can("view").the("SpaceInfo")).toBe(true);
});

test("every community role gets notifications; no role, none", () => {
	for (const role of ["guest", "member", "core", "board", "admin"] as const)
		expect(someoneIn(role).can("view").the("Notifications")).toBe(true);
	expect(someoneIn("none").can("view").the("Notifications")).toBe(false);
	expect(someoneIn("none").can("view").the("Space")).toBe(false);
});

test("every community tier views Perks; only the board creates and manages them", () => {
	for (const role of ["guest", "member", "core"] as const) {
		const { can } = someoneIn(role);
		expect(can("view").the("Perks")).toBe(true);
		expect(can("create").the("Perks")).toBe(false);
		expect(can("manage").the("Perks")).toBe(false);
	}
	for (const role of ["board", "admin"] as const) {
		const { can } = someoneIn(role);
		expect(can("view").the("Perks")).toBe(true);
		expect(can("create").the("Perks")).toBe(true);
		expect(can("manage").the("Perks")).toBe(true);
	}
});

test("staff and no role do not see Perks", () => {
	expect(someoneIn("staff").can("view").the("Perks")).toBe(false);
	expect(someoneIn("none").can("view").the("Perks")).toBe(false);
});

test("sentenceFor answers like the ability, whichever article is used", () => {
	const can = sentenceFor(() => defineAbilityFor("board"));
	expect(can.I("manage").the("Space")).toBe(true);
	expect(can.I("manage").a("Space")).toBe(true);
	expect(can.I("manage").an("Space")).toBe(true);
	const member = sentenceFor(() => defineAbilityFor("member"));
	expect(member.I("manage").the("Space")).toBe(false);
	expect(member.I("view").the("Space")).toBe(true);
});

test("someoneIn(role) asks the role's ability as a sentence", () => {
	expect(someoneIn("board").can("manage").the("Perks")).toBe(true);
	expect(someoneIn("member").can("manage").the("Perks")).toBe(false);
});

test("can.I.open(desc) checks the descriptor's own action and subject", () => {
	const desc = { ability: { action: "view", subject: "Tasks" } } as const;
	expect(sentenceFor(() => defineAbilityFor("board")).I.open(desc)).toBe(
		true
	);
	expect(someoneIn("none").can.open(desc)).toBe(false);
});

test("sentenceFor re-reads the ability, so a memo follows a role change", () => {
	createRoot((dispose) => {
		const [role, setRole] = createSignal<"member" | "board">("member");
		const can = sentenceFor(createMemo(() => defineAbilityFor(role())));
		const canManage = createMemo(() => can.I("manage").the("Space"));
		// tsgolint-disable-next-line solid-reactivity -- untracked read to observe the memo after each signal write
		expect(canManage()).toBe(false);
		setRole("board");
		// tsgolint-disable-next-line solid-reactivity -- untracked read to observe the memo after each signal write
		expect(canManage()).toBe(true);
		dispose();
	});
});

function Probe() {
	const can = useCan();
	return <p>{can.I("view").the("Tasks") ? "yes" : "no"}</p>;
}

test("useCan reads the AbilityProvider role", () => {
	const board = render(() => (
		<AbilityProvider role="board">
			<Probe />
		</AbilityProvider>
	));
	expect(board.container.textContent).toBe("yes");
	board.unmount();
	const member = render(() => (
		<AbilityProvider role="member">
			<Probe />
		</AbilityProvider>
	));
	expect(member.container.textContent).toBe("no");
});

test("useCan follows a role change after mount", () => {
	const [role, setRole] = createSignal<"member" | "board">("member");
	const view = render(() => (
		<AbilityProvider role={role()}>
			<Probe />
		</AbilityProvider>
	));
	expect(view.container.textContent).toBe("no");
	setRole("board");
	expect(view.container.textContent).toBe("yes");
});

test("core members view and manage Tasks; members do not", () => {
	const { can } = someoneIn("core");
	expect(can("view").the("Tasks")).toBe(true);
	expect(can("manage").the("Tasks")).toBe(true);
	expect(someoneIn("member").can("manage").the("Tasks")).toBe(false);
});
