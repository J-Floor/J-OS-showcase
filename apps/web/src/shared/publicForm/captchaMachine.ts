import { machine } from "@j-os/machine";

/** One widget's check: `ready` holds a token nobody has taken yet, and when it
 *  came. */
export type CaptchaState =
	| { kind: "idle" }
	| { kind: "loading" }
	| { kind: "solving" }
	| { kind: "ready"; token: string; solvedAt: number }
	| { kind: "failed" };

export type CaptchaEvent =
	| { type: "started" }
	| { type: "loaded" }
	| { type: "solved"; token: string; at: number }
	| { type: "expired" }
	| { type: "failed" }
	| { type: "taken" };

export const initialCaptcha: CaptchaState = { kind: "idle" };

type Solved = Extract<CaptchaEvent, { type: "solved" }>;

function ready(solved: Solved): CaptchaState {
	return { kind: "ready", token: solved.token, solvedAt: solved.at };
}

// `loading` waits for Turnstile's script, `solving` for its widget. Turnstile
// renews an expired token by itself, so `expired` goes back to solving, and a
// newer token replaces an older one. A token that is taken starts a new check:
// the widget resets. A widget can still solve after it reported a failure.
const captchaMachine = machine<CaptchaState, CaptchaEvent>({
	name: "captcha check",
}).on({
	idle: {
		started: () => ({ kind: "loading" }),
		loaded: "ignore",
		solved: "ignore",
		expired: "ignore",
		failed: "ignore",
		taken: "ignore",
	},
	loading: {
		started: "ignore",
		loaded: () => ({ kind: "solving" }),
		solved: "ignore",
		expired: "ignore",
		failed: () => ({ kind: "failed" }),
		taken: "ignore",
	},
	solving: {
		started: "ignore",
		loaded: "ignore",
		solved: (_state, event) => ready(event),
		expired: "ignore",
		failed: () => ({ kind: "failed" }),
		taken: "ignore",
	},
	ready: {
		started: "ignore",
		loaded: "ignore",
		solved: (_state, event) => ready(event),
		expired: () => ({ kind: "solving" }),
		failed: "ignore",
		taken: () => ({ kind: "solving" }),
	},
	failed: {
		started: () => ({ kind: "loading" }),
		loaded: "ignore",
		solved: (_state, event) => ready(event),
		expired: "ignore",
		failed: "ignore",
		taken: "ignore",
	},
});

export const captchaTransition = captchaMachine.transition;
