import { initialReveal, transition } from "./reveal.ts";
function target(value: number) {
	return { type: "target", value } as const;
}
function frame(elapsedMs: number) {
	return { type: "frame", elapsedMs } as const;
}
const moving = transition(initialReveal, target(0.5));
const paused = transition(moving, frame(700));
const resumed = transition(paused, target(1));
const complete = transition(resumed, frame(700));

test.each([
	[moving, target(0.25), { kind: "advancing", target: 0.25, progress: 0 }],
	[moving, frame(700), { kind: "paused", progress: 0.5 }],
	[paused, frame(3000), paused],
	[paused, target(0.4), paused],
	[paused, target(1), { kind: "advancing", progress: 0.5, target: 1 }],
	[complete, target(0), complete],
	[complete, frame(50), complete],
] as const)("transition %o with %o", (state, event, expected) => {
	expect(transition(state, event)).toMatchObject(expected);
});

test("ease-out over 700ms of active time with no overshoot credit", () => {
	const start = transition(initialReveal, target(1));
	expect(transition(start, frame(350)).progress).toBeCloseTo(0.68464, 4);
	expect(transition(start, frame(699)).kind).toBe("advancing");
	expect(transition(start, frame(700))).toMatchObject({
		kind: "complete",
		progress: 1,
	});
	expect(resumed).toMatchObject({ kind: "advancing", progress: 0.5 });
	expect(transition(resumed, frame(1)).progress).toBeCloseTo(0.5, 2);
});

test.each([100, 350])(
	"a replacement page caps an in-flight reveal after %i ms",
	(elapsedMs) => {
		const current = transition(
			transition(initialReveal, target(1)),
			frame(elapsedMs)
		);
		const replacement = transition(current, target(0.55));
		expect(replacement.progress).toBe(current.progress);
		const cap = Math.max(current.progress, 0.55);
		expect(transition(replacement, frame(1000))).toMatchObject({
			kind: "paused",
			target: cap,
			progress: cap,
		});
	}
);
