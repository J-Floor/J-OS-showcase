import { expect, test } from "vitest";

import {
	gateOf,
	splashWaitFor,
	transitionBoot,
	bootViewOf,
	type Gate,
	type SplashEvent,
	type SplashState,
} from "./bootMachine.ts";

const app = { kind: "app", role: "member" } as const;
test.each([
	[true, false, undefined, undefined, { kind: "pending" }],
	[true, true, "member", false, { kind: "pending" }],
	[false, false, "member", false, { kind: "signedOut" }],
	[false, true, undefined, true, { kind: "pending" }],
	[false, true, "member", undefined, { kind: "pending" }],
	[false, true, "none", true, { kind: "needsOnboarding" }],
	[false, true, "member", true, { kind: "needsOnboarding" }],
	[false, true, "none", false, { kind: "noAccess" }],
	[false, true, "member", false, app],
] as const)(
	"session pending %s, signed in %s, role %s, onboarding %s",
	(isSessionPending, isSignedIn, role, needsOnboarding, expected) => {
		expect(
			gateOf({ isSessionPending, isSignedIn, role, needsOnboarding })
		).toEqual(expected);
	}
);

const waiting = { kind: "waiting", animation: "growth" } as const;
const elapsed = { kind: "waiting", animation: "done" } as const;
const warming = {
	kind: "warming",
	animation: "growth",
	pageReady: false,
} as const;
const ready = { ...warming, pageReady: true } as const;
const slow = { ...warming, animation: "done" } as const;
const lifted = { kind: "lifted" } as const;
const resume = { ...waiting, animation: "paint" } as const;
const resuming = { ...warming, animation: "paint" } as const;
const paintedPage = { ...resuming, pageReady: true } as const;
const events: SplashEvent[] = [
	{ type: "decided", waitFor: "nothing" },
	{ type: "decided", waitFor: "animationOnly" },
	{ type: "decided", waitFor: "page" },
	{ type: "animationDone" },
	{ type: "pageReady" },
	{ type: "capElapsed" },
	{ type: "pageChanged" },
];
test.each<[SplashState, SplashState[]]>([
	[resume, [lifted, paintedPage, resuming, elapsed, resume, resume, resume]],
	[
		resuming,
		[
			lifted,
			paintedPage,
			resuming,
			slow,
			paintedPage,
			paintedPage,
			resuming,
		],
	],
	[
		paintedPage,
		[
			lifted,
			paintedPage,
			paintedPage,
			lifted,
			paintedPage,
			paintedPage,
			resuming,
		],
	],
	[waiting, [lifted, ready, warming, elapsed, waiting, waiting, waiting]],
	[elapsed, [lifted, lifted, slow, elapsed, elapsed, elapsed, elapsed]],
	[warming, [lifted, ready, warming, slow, ready, ready, warming]],
	[ready, [lifted, ready, ready, lifted, ready, ready, warming]],
	[slow, [lifted, lifted, slow, slow, lifted, lifted, slow]],
	[lifted, [lifted, lifted, lifted, lifted, lifted, lifted, lifted]],
])("transitions from %j", (state, expected) => {
	expect(events.map((event) => transitionBoot(state, event))).toEqual(
		expected
	);
});

test.each<[Gate, string | undefined, string | undefined]>([
	[{ kind: "pending" }, undefined, undefined],
	[{ kind: "signedOut" }, "nothing", "nothing"],
	[{ kind: "noAccess" }, "animationOnly", "animationOnly"],
	[{ kind: "needsOnboarding" }, "animationOnly", "animationOnly"],
	[app, "animationOnly", "page"],
])("waits and renders for %j", (gate, withoutPage, withPage) => {
	expect(splashWaitFor(gate, false)).toBe(withoutPage);
	expect(splashWaitFor(gate, true)).toBe(withPage);
	expect(bootViewOf(gate, waiting)).toEqual({ kind: "splash" });
	expect(bootViewOf(gate, warming)).toEqual({ kind: "splash" });
	expect(bootViewOf(gate, lifted)).toEqual(
		gate.kind === "pending" ? { kind: "splash" } : gate
	);
});
