import { expect, test } from "vitest";

import {
	gateOf,
	splashWaitFor,
	splashProgress,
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
const warming = {
	kind: "warming",
	animation: "growth",
	page: "locating",
} as const;
const known = { ...warming, page: "known" } as const;
const chunk = { ...warming, page: "chunk" } as const;
const ready = { ...warming, page: "ready" } as const;
const capped = { ...warming, page: "capped" } as const;
const hold = { ...ready, animation: "holding" } as const;
const changed = { ...known, animation: "holding" } as const;
const done = { ...known, animation: "done" } as const;
const lifted = { kind: "lifted" } as const;
const resume = { ...waiting, animation: "paint" } as const;
const painted = { ...waiting, animation: "done" } as const;
const resuming = { ...known, animation: "paint" } as const;
const paintedPage = { ...ready, animation: "paint" } as const;
const events: SplashEvent[] = [
	{ type: "decided", waitFor: "nothing" },
	{ type: "decided", waitFor: "animationOnly" },
	{ type: "decided", waitFor: "page" },
	{ type: "chunkSettled" },
	{ type: "pageReady" },
	{ type: "capElapsed" },
	{ type: "logoComplete" },
	{ type: "animationDone" },
];
test.each<[SplashState, SplashState[]]>([
	[
		waiting,
		[
			lifted,
			ready,
			known,
			waiting,
			waiting,
			waiting,
			{ ...waiting, animation: "holding" },
			waiting,
		],
	],
	[
		warming,
		[
			lifted,
			ready,
			known,
			warming,
			warming,
			capped,
			{ ...warming, animation: "holding" },
			warming,
		],
	],
	[known, [lifted, ready, known, chunk, ready, capped, changed, known]],
	[
		chunk,
		[
			lifted,
			ready,
			known,
			chunk,
			ready,
			capped,
			{ ...chunk, animation: "holding" },
			chunk,
		],
	],
	[ready, [lifted, ready, known, ready, ready, capped, hold, ready]],
	[
		capped,
		[
			lifted,
			capped,
			capped,
			capped,
			capped,
			capped,
			{ ...capped, animation: "holding" },
			capped,
		],
	],
	[
		hold,
		[
			lifted,
			hold,
			changed,
			hold,
			hold,
			{ ...hold, page: "capped" },
			hold,
			lifted,
		],
	],
	[
		changed,
		[
			lifted,
			hold,
			changed,
			{ ...changed, page: "chunk" },
			hold,
			{ ...changed, page: "capped" },
			changed,
			done,
		],
	],
	[
		done,
		[
			lifted,
			lifted,
			done,
			{ ...done, page: "chunk" },
			lifted,
			lifted,
			done,
			done,
		],
	],
	[
		resume,
		[
			lifted,
			paintedPage,
			resuming,
			resume,
			resume,
			resume,
			resume,
			painted,
		],
	],
	[
		painted,
		[lifted, lifted, done, painted, painted, painted, painted, painted],
	],
	[
		resuming,
		[
			lifted,
			paintedPage,
			resuming,
			{ ...resuming, page: "chunk" },
			paintedPage,
			{ ...resuming, page: "capped" },
			resuming,
			done,
		],
	],
	[
		paintedPage,
		[
			lifted,
			paintedPage,
			resuming,
			paintedPage,
			paintedPage,
			{ ...paintedPage, page: "capped" },
			paintedPage,
			lifted,
		],
	],
	[lifted, events.map(() => lifted)],
])("transitions from %j", (state, expected) => {
	expect(events.map((event) => transitionBoot(state, event))).toEqual(
		expected
	);
});

test.each<[SplashState, boolean, number]>([
	[waiting, false, 0.05],
	[waiting, true, 0.25],
	[warming, true, 0.45],
	[known, true, 0.55],
	[chunk, true, 0.75],
	[ready, true, 1],
	[hold, true, 1],
	[changed, true, 1],
	[capped, true, 1],
	[lifted, true, 1],
])("progress for %j with session %s", (state, signedIn, value) => {
	expect(splashProgress(state, signedIn)).toBe(value);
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

test("an unknown path clears page readiness while the gate is resolved", () => {
	expect(transitionBoot(ready, { type: "decided", waitFor: "path" })).toEqual(
		warming
	);
	expect(
		transitionBoot(ready, { type: "decided", waitFor: undefined })
	).toEqual(waiting);
});
