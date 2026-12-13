import { describe, expect, it } from "vitest";

import { CliError } from "./cliError.ts";
import {
	type ApprovalEvent,
	type ApprovalState,
	type HeldItem,
	type ItemOutcome,
	transition,
} from "./approvalMachine.ts";

const EXPIRES_MS = Date.parse("2026-12-12T13:10:00Z");
const BEFORE_MS = Date.parse("2026-12-12T13:00:00Z");
const ERROR = new CliError("boom", 1);
const RETRYABLE = new CliError("Cannot reach J-OS", 5, { code: "NetworkUnreachable", retryable: true });
const ITEM: HeldItem = { command: "perks.decide", args: { requestId: "p1", approve: true } };
const OUTCOME: ItemOutcome = { label: "Perk p1", ok: true, message: "done" };
const ARGV = ["perks", "decide", "--request-id", "p1", "--approve"];
const OPEN = [{ label: "Perk p1", status: "open" as const }];

const STATES: Record<ApprovalState["kind"], ApprovalState> = {
	requesting: { kind: "requesting", items: [ITEM], argv: ARGV },
	waiting: { kind: "waiting", id: "a1", url: "https://example.com/cli/approve?id=a1", expiresAtMs: EXPIRES_MS, items: [ITEM], argv: ARGV },
	running: { kind: "running", id: "a1", items: [ITEM], labels: ["Perk p1"], outcomes: [undefined] },
	finished: { kind: "finished", id: "a1", outcomes: [OUTCOME] },
	denied: { kind: "denied", id: "a1", argv: ARGV },
	expired: { kind: "expired", id: "a1", argv: ARGV, items: OPEN },
	failed: { kind: "failed", error: ERROR },
};

const EVENTS = {
	requested: { type: "requested", id: "a1", url: "https://example.com/cli/approve?id=a1", expiresAtMs: EXPIRES_MS },
	requestFailed: { type: "requestFailed", error: ERROR },
	pollPending: { type: "polled", status: { state: "pending", items: OPEN }, nowMs: BEFORE_MS },
	pollPendingAtDeadline: { type: "polled", status: { state: "pending", items: OPEN }, nowMs: EXPIRES_MS },
	pollApproved: { type: "polled", status: { state: "approved", items: OPEN }, nowMs: BEFORE_MS },
	pollApprovedTwo: {
		type: "polled",
		status: { state: "approved", items: [{ label: "Perk p1", status: "open" }, { label: "Perk p2", status: "open" }] },
		nowMs: BEFORE_MS,
	},
	pollDenied: { type: "polled", status: { state: "denied", items: OPEN }, nowMs: BEFORE_MS },
	pollExpired: { type: "polled", status: { state: "expired", items: OPEN }, nowMs: BEFORE_MS },
	pollDone: { type: "polled", status: { state: "done", items: [{ label: "Perk p1", status: "used" }] }, nowMs: BEFORE_MS },
	pollFailedRetryable: { type: "pollFailed", error: RETRYABLE, nowMs: BEFORE_MS },
	pollFailedRetryableAtDeadline: { type: "pollFailed", error: RETRYABLE, nowMs: EXPIRES_MS },
	pollFailedFatal: { type: "pollFailed", error: ERROR, nowMs: BEFORE_MS },
	lost: { type: "lost", error: ERROR },
	itemDone: { type: "itemDone", index: 0, outcome: OUTCOME },
} satisfies Record<string, ApprovalEvent>;

type StateName = keyof typeof STATES;
type EventName = keyof typeof EVENTS;

/** The state each (state, event) pair moves to. A pair not listed stays in its state. */
const MOVES: Partial<Record<`${StateName} ${EventName}`, ApprovalState["kind"]>> = {
	"requesting requested": "waiting",
	"requesting requestFailed": "failed",
	"waiting pollApproved": "running",
	"waiting pollApprovedTwo": "failed",
	"waiting pollDenied": "denied",
	"waiting pollExpired": "expired",
	"waiting pollPendingAtDeadline": "expired",
	"waiting pollDone": "finished",
	"waiting pollFailedFatal": "failed",
	"waiting pollFailedRetryableAtDeadline": "failed",
	"waiting lost": "failed",
	"running itemDone": "finished",
};

describe("approval transition: every state and event", () => {
	const stateNames = Object.keys(STATES) as StateName[];
	const eventNames = Object.keys(EVENTS) as EventName[];
	for (const state of stateNames) {
		for (const event of eventNames) {
			const expected = MOVES[`${state} ${event}`] ?? state;
			it(`${state} + ${event} -> ${expected}`, () => {
				expect(transition(STATES[state], EVENTS[event]).kind).toBe(expected);
			});
		}
	}
});

describe("approval transition: details", () => {
	it("keeps the approval id and the calls when a request is made", () => {
		const next = transition(STATES.requesting, EVENTS.requested);
		expect(next).toMatchObject({ kind: "waiting", id: "a1", items: [ITEM], argv: ARGV });
	});

	it("carries the server's labels into the running state, with no outcome yet for an open call", () => {
		const next = transition(STATES.waiting, EVENTS.pollApproved);
		expect(next).toMatchObject({ kind: "running", labels: ["Perk p1"], outcomes: [undefined] });
	});

	it("counts each outcome and finishes after the last call", () => {
		const twoCalls: ApprovalState = {
			kind: "running",
			id: "a1",
			items: [ITEM, ITEM],
			labels: ["Perk p1", "Perk p2"],
			outcomes: [undefined, undefined],
		};
		const once = transition(twoCalls, { type: "itemDone", index: 0, outcome: OUTCOME });
		expect(once).toMatchObject({ kind: "running", outcomes: [OUTCOME, undefined] });
		expect(transition(once, { type: "itemDone", index: 1, outcome: OUTCOME }).kind).toBe("finished");
	});

	it("resumes an approved run: a used call keeps its outcome and an open call still runs", () => {
		const waitingTwo: ApprovalState = { kind: "waiting", id: "a1", url: "https://example.com/cli/approve?id=a1", expiresAtMs: EXPIRES_MS, items: [ITEM, ITEM], argv: ARGV };
		const next = transition(waitingTwo, {
			type: "polled",
			status: {
				state: "approved",
				items: [
					{ label: "Perk p1", status: "used" },
					{ label: "Perk p2", status: "open" },
				],
			},
			nowMs: BEFORE_MS,
		});
		expect(next).toMatchObject({
			kind: "running",
			outcomes: [{ label: "Perk p1", ok: true, message: "already ran" }, undefined],
		});
	});

	it("finishes at once when an approved run has no open call left", () => {
		const next = transition(STATES.waiting, {
			type: "polled",
			status: { state: "approved", items: [{ label: "Perk p1", status: "used" }] },
			nowMs: BEFORE_MS,
		});
		expect(next).toMatchObject({ kind: "finished", outcomes: [{ label: "Perk p1", ok: true, message: "already ran" }] });
	});

	it("takes the outcomes of a done approval from each call's status", () => {
		const next = transition(STATES.waiting, {
			type: "polled",
			status: {
				state: "done",
				items: [
					{ label: "Perk p1", status: "used" },
					{ label: "Perk p2", status: "used" },
					{ label: "Perk p3", status: "open" },
				],
			},
			nowMs: EXPIRES_MS + 1,
		});
		expect(next).toMatchObject({
			kind: "finished",
			outcomes: [
				{ label: "Perk p1", ok: true },
				{ label: "Perk p2", ok: true },
				{ label: "Perk p3", ok: false, message: "not run" },
			],
		});
	});

	it("keeps the server's items when a pending approval expires at the deadline", () => {
		const next = transition(STATES.waiting, EVENTS.pollPendingAtDeadline);
		expect(next).toMatchObject({ kind: "expired", items: OPEN });
	});

	it("keeps waiting after a retryable poll failure before the deadline", () => {
		expect(transition(STATES.waiting, EVENTS.pollFailedRetryable).kind).toBe("waiting");
	});

	it("fails with the poll's own error, not expiry, when the last poll before the deadline could not reach J-OS", () => {
		const next = transition(STATES.waiting, EVENTS.pollFailedRetryableAtDeadline);
		expect(next).toMatchObject({ kind: "failed", error: RETRYABLE });
	});

	it("fails with the poll's own error for any error that is not retryable", () => {
		expect(transition(STATES.waiting, EVENTS.pollFailedFatal)).toMatchObject({ kind: "failed", error: ERROR });
	});

	it("fails rather than runs when the server and this CLI disagree on the call count", () => {
		expect(transition(STATES.waiting, EVENTS.pollApprovedTwo).kind).toBe("failed");
	});
});
