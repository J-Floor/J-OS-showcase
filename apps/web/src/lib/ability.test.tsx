// @vitest-environment happy-dom
import { render } from "@solidjs/testing-library";
import { createMemo, createRoot, createSignal } from "solid-js";
import { expect, test } from "vitest";

import {
	AbilityProvider,
	defineAbilityFor,
	sentenceFor,
	useCan,
} from "./ability.tsx";

test("board can manage Tasks; member cannot view", () => {
	expect(defineAbilityFor("board").can("manage", "Tasks")).toBe(true);
	expect(defineAbilityFor("admin").can("manage", "Tasks")).toBe(true);
	expect(defineAbilityFor("member").can("view", "Tasks")).toBe(false);
	expect(defineAbilityFor("guest").can("view", "Tasks")).toBe(false);
});

test("members and guests can view Community (read-only) but not manage it", () => {
	for (const role of ["member", "core", "guest"] as const) {
		expect(defineAbilityFor(role).can("view", "Community")).toBe(true);
		// Triage tabs stay board-only.
		expect(defineAbilityFor(role).can("view", "Applications")).toBe(false);
		expect(defineAbilityFor(role).can("manage", "Community")).toBe(false);
	}
	// A prospect (no access, reads as role "none") still can't view it.
	expect(defineAbilityFor("none").can("view", "Community")).toBe(false);
});

test("board can create/manage Events; member and guest can only view", () => {
	expect(defineAbilityFor("board").can("create", "Events")).toBe(true);
	expect(defineAbilityFor("admin").can("create", "Events")).toBe(true);
	expect(defineAbilityFor("board").can("manage", "Events")).toBe(true);
	expect(defineAbilityFor("member").can("create", "Events")).toBe(false);
	expect(defineAbilityFor("guest").can("create", "Events")).toBe(false);
	expect(defineAbilityFor("member").can("view", "Events")).toBe(true);
	expect(defineAbilityFor("guest").can("view", "Events")).toBe(true);
});

test("board can manage Space; member cannot", () => {
	expect(defineAbilityFor("board").can("manage", "Space")).toBe(true);
	expect(defineAbilityFor("admin").can("manage", "Space")).toBe(true);
	expect(defineAbilityFor("member").can("manage", "Space")).toBe(false);
});

test("board can view Inventory; member, guest, and core cannot", () => {
	expect(defineAbilityFor("board").can("view", "Inventory")).toBe(true);
	expect(defineAbilityFor("admin").can("manage", "Inventory")).toBe(true);
	expect(defineAbilityFor("member").can("view", "Inventory")).toBe(false);
	expect(defineAbilityFor("guest").can("view", "Inventory")).toBe(false);
	expect(defineAbilityFor("core").can("view", "Inventory")).toBe(false);
});

test("lets only board level view Analytics", () => {
	expect(defineAbilityFor("board").can("view", "Analytics")).toBe(true);
	expect(defineAbilityFor("admin").can("view", "Analytics")).toBe(true);
	for (const role of ["member", "core", "staff", "guest"] as const)
		expect(defineAbilityFor(role).can("view", "Analytics")).toBe(false);
});

test("staff sees Space and Community, nothing else", () => {
	const ability = defineAbilityFor("staff");
	expect(ability.can("view", "Space")).toBe(true);
	expect(ability.can("view", "Community")).toBe(true);
	expect(ability.can("view", "SpaceInfo")).toBe(false);
	expect(ability.can("view", "Events")).toBe(false);
	expect(ability.can("view", "Notifications")).toBe(false);
	expect(ability.can("view", "Tasks")).toBe(false);
	expect(ability.can("view", "Applications")).toBe(false);
});

test("members still see the space info", () => {
	expect(defineAbilityFor("member").can("view", "SpaceInfo")).toBe(true);
});

test("every community role gets notifications; no role, none", () => {
	for (const role of ["guest", "member", "core", "board", "admin"] as const)
		expect(defineAbilityFor(role).can("view", "Notifications")).toBe(true);
	expect(defineAbilityFor("none").can("view", "Notifications")).toBe(false);
	expect(defineAbilityFor("none").can("view", "Space")).toBe(false);
});

test("every community tier views Perks; only the board creates and manages them", () => {
	for (const role of ["guest", "member", "core"] as const) {
		const ability = defineAbilityFor(role);
		expect(ability.can("view", "Perks")).toBe(true);
		expect(ability.can("create", "Perks")).toBe(false);
		expect(ability.can("manage", "Perks")).toBe(false);
	}
	for (const role of ["board", "admin"] as const) {
		const ability = defineAbilityFor(role);
		expect(ability.can("view", "Perks")).toBe(true);
		expect(ability.can("create", "Perks")).toBe(true);
		expect(ability.can("manage", "Perks")).toBe(true);
	}
});

test("staff and no role do not see Perks", () => {
	expect(defineAbilityFor("staff").can("view", "Perks")).toBe(false);
	expect(defineAbilityFor("none").can("view", "Perks")).toBe(false);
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
	const core = defineAbilityFor("core");
	expect(core.can("view", "Tasks")).toBe(true);
	expect(core.can("manage", "Tasks")).toBe(true);
	expect(defineAbilityFor("member").can("manage", "Tasks")).toBe(false);
});
