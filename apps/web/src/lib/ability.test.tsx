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

test("sentenceFor answers like the ability, whichever article is used", () => {
	const can = sentenceFor(() => defineAbilityFor("board"));
	expect(can.I("manage").the("Space")).toBe(true);
	expect(can.I("manage").a("Space")).toBe(true);
	expect(can.I("manage").an("Space")).toBe(true);
	const member = sentenceFor(() => defineAbilityFor("member"));
	expect(member.I("manage").the("Space")).toBe(false);
	expect(member.I("view").the("Space")).toBe(true);
});

test.each([
	["view", "Perks", true],
	["view", "Tasks", false],
	["manage", "Perks", false],
] as const)(
	"can.open(desc) asks for the descriptor's own action and subject: a member, %s %s: %s",
	(action, subject, canOpen) => {
		const descriptor = { ability: { action, subject } };
		expect(someoneIn("member").can.open(descriptor)).toBe(canOpen);
	}
);

test("sentenceFor re-reads the ability, so a memo follows a role change", () => {
	createRoot((dispose) => {
		const [role, setRole] = createSignal<"member" | "board">("member");
		const can = sentenceFor(createMemo(() => defineAbilityFor(role())));
		const canManage = createMemo(() => can.I("manage").the("Space"));
		// oxlint-disable-next-line solid-reactivity -- untracked read to observe the memo after each signal write
		expect(canManage()).toBe(false);
		setRole("board");
		// oxlint-disable-next-line solid-reactivity -- untracked read to observe the memo after each signal write
		expect(canManage()).toBe(true);
		dispose();
	});
});

function Probe() {
	const can = useCan();
	return <p>{can.I("view").the("Tasks") ? "yes" : "no"}</p>;
}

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
