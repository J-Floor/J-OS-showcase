import { describe, expect, it } from "vitest";

import { CliError } from "../cliError.ts";

import {
	type LoginEvent,
	type LoginState,
	type Poll,
	transition,
} from "./loginMachine.ts";

const EXPIRES_MS = Date.parse("2026-12-12T13:12:00Z");
const BEFORE_MS = Date.parse("2026-12-12T13:00:00Z");
const ERROR = new CliError("boom", 1);

const STATES: Record<LoginState["kind"], LoginState> = {
	starting: { kind: "starting" },
	waiting: { kind: "waiting", pollSecret: "poll", expiresAtMs: EXPIRES_MS },
	saving: {
		kind: "saving",
		sessionToken: "session",
		name: "Ada",
		tier: "board",
		expiresAtMs: EXPIRES_MS,
	},
	signedIn: {
		kind: "signedIn",
		name: "Ada",
		tier: "board",
		expiresAtMs: EXPIRES_MS,
	},
	stopped: {
		kind: "stopped",
		reason: "denied",
		error: new CliError("denied", 1),
	},
};

function polled(poll: Poll): LoginEvent {
	return { type: "polled", poll };
}

const EVENTS = {
	started: {
		type: "started",
		started: {
			pollSecret: "poll",
			expiresAt: new Date(EXPIRES_MS),
			url: "https://example.com/cli/login/abc",
		},
	},
	startFailed: { type: "startFailed", error: ERROR },
	tickBeforeDeadline: { type: "tick", nowMs: BEFORE_MS },
	tickAtDeadline: { type: "tick", nowMs: EXPIRES_MS },
	pollPending: polled({ status: "pending" }),
	pollPaired: polled({
		status: "paired",
		sessionToken: "session",
		name: "Ada",
		tier: "board",
		expiresAtMs: EXPIRES_MS,
	}),
	pollDenied: polled({ status: "denied" }),
	pollExpired: polled({ status: "expired" }),
	pollUnknown: polled({ status: "unknown" }),
	pollRateLimited: polled({ status: "rate-limited" }),
	pollUnavailable: polled({ status: "unavailable" }),
	pollFailed: { type: "pollFailed", error: ERROR },
	saved: { type: "saved" },
	saveFailed: { type: "saveFailed", error: ERROR },
} satisfies Record<string, LoginEvent>;

type EventName = keyof typeof EVENTS;
type Kind = LoginState["kind"];

function everyEvent(kind: Kind): Record<EventName, Kind> {
	return Object.fromEntries(
		Object.keys(EVENTS).map((name) => [name, kind])
	) as Record<EventName, Kind>;
}

// Expected next kind for each state (rows) and event (columns).
const NEXT: Record<Kind, Record<EventName, Kind>> = {
	starting: {
		...everyEvent("starting"),
		started: "waiting",
		startFailed: "stopped",
	},
	waiting: {
		...everyEvent("waiting"),
		tickAtDeadline: "stopped",
		pollDenied: "stopped",
		pollExpired: "stopped",
		pollUnknown: "stopped",
		pollPaired: "saving",
		pollFailed: "stopped",
	},
	saving: {
		...everyEvent("saving"),
		saved: "signedIn",
		saveFailed: "stopped",
	},
	signedIn: everyEvent("signedIn"),
	stopped: everyEvent("stopped"),
};

const CASES = (Object.keys(STATES) as Kind[]).flatMap((kind) =>
	(Object.keys(EVENTS) as EventName[]).map(
		(event) => [kind, event, NEXT[kind][event]] as const
	)
);

describe("login state machine", () => {
	it.each(CASES)("%s + %s -> %s", (kind, event, want) => {
		const next = transition(STATES[kind], EVENTS[event]);
		expect(next.kind).toBe(want);
	});

	it("stops a waiting login as expired with exit 2 at the deadline", () => {
		const next = transition(STATES.waiting, EVENTS.tickAtDeadline);
		expect(next).toMatchObject({ kind: "stopped", reason: "expired" });
		expect(next.kind === "stopped" && next.error.exitCode).toBe(2);
	});

	it.each([
		["pollDenied", "denied", 1],
		["pollExpired", "expired", 2],
		["pollUnknown", "unknown", 1],
		["pollFailed", "failed", 1],
	] as const)("%s stops with reason %s and exit %i", (event, reason, exit) => {
		const next = transition(STATES.waiting, EVENTS[event]);
		expect(next).toMatchObject({ kind: "stopped", reason });
		expect(next.kind === "stopped" && next.error.exitCode).toBe(exit);
	});

	it("keeps waiting on pending, rate-limited and unavailable polls", () => {
		for (const event of [
			"pollPending",
			"pollRateLimited",
			"pollUnavailable",
		] as const) {
			expect(transition(STATES.waiting, EVENTS[event])).toBe(
				STATES.waiting
			);
		}
	});

	it("carries the pairing into saving, then signedIn once saved", () => {
		const saving = transition(STATES.waiting, EVENTS.pollPaired);
		expect(saving).toEqual({
			kind: "saving",
			sessionToken: "session",
			name: "Ada",
			tier: "board",
			expiresAtMs: EXPIRES_MS,
		});
		expect(transition(saving, { type: "saved" })).toEqual({
			kind: "signedIn",
			name: "Ada",
			tier: "board",
			expiresAtMs: EXPIRES_MS,
		});
	});

	it("starts waiting with the poll secret and the deadline", () => {
		const next = transition(STATES.starting, EVENTS.started);
		expect(next).toEqual({
			kind: "waiting",
			pollSecret: "poll",
			expiresAtMs: EXPIRES_MS,
		});
	});
});
