import { describe, expect, it } from "vitest";

import {
	type ApprovalEvent,
	type ApprovalState,
	transition,
} from "./approvalMachine.ts";

const EXPIRES_AT = 1_000;
const BEFORE = EXPIRES_AT - 1;
const AT = EXPIRES_AT;
const AFTER = EXPIRES_AT + 1;
const TIMES = { before: BEFORE, at: AT, after: AFTER } as const;
const ITEM_COUNT = 2;

function approve(now: number): ApprovalEvent {
	return { type: "approve", now };
}
function deny(now: number): ApprovalEvent {
	return { type: "deny", now };
}
function useItem(index: number, now: number): ApprovalEvent {
	return { type: "useItem", index, now };
}
function revoke(now: number): ApprovalEvent {
	return { type: "revoke", now };
}
function tick(now: number): ApprovalEvent {
	return { type: "tick", now };
}

const PENDING: ApprovalState = { kind: "pending", expiresAt: EXPIRES_AT };
const APPROVED: ApprovalState = {
	kind: "approved",
	expiresAt: EXPIRES_AT,
	items: ["open", "open"],
};
const APPROVED_ONE_LEFT: ApprovalState = {
	kind: "approved",
	expiresAt: EXPIRES_AT,
	items: ["used", "open"],
};
const DENIED: ApprovalState = { kind: "denied" };
const EXPIRED: ApprovalState = { kind: "expired" };
const DONE: ApprovalState = { kind: "done" };

describe("transition: pending", () => {
	it.each<[string, ApprovalEvent, ApprovalState]>([
		["approve before expiry", approve(BEFORE), APPROVED],
		["deny before expiry", deny(BEFORE), DENIED],
		["useItem before expiry", useItem(0, BEFORE), PENDING],
		["revoke before expiry", revoke(BEFORE), EXPIRED],
		["tick before expiry", tick(BEFORE), PENDING],
		["approve at expiry", approve(AT), EXPIRED],
		["deny at expiry", deny(AT), EXPIRED],
		["useItem at expiry", useItem(0, AT), EXPIRED],
		["tick at expiry", tick(AT), EXPIRED],
		["approve after expiry", approve(AFTER), EXPIRED],
		["deny after expiry", deny(AFTER), EXPIRED],
		["useItem after expiry", useItem(0, AFTER), EXPIRED],
		["tick after expiry", tick(AFTER), EXPIRED],
	])("%s", (_label, event, expected) => {
		expect(transition(PENDING, event, ITEM_COUNT)).toEqual(expected);
	});

	it("approve opens every item", () => {
		expect(transition(PENDING, approve(BEFORE), 3)).toEqual({
			kind: "approved",
			expiresAt: EXPIRES_AT,
			items: ["open", "open", "open"],
		});
	});

	it("approve covering no items goes straight to done", () => {
		expect(transition(PENDING, approve(BEFORE), 0)).toEqual(DONE);
	});
});

describe("transition: approved", () => {
	it.each<[string, ApprovalState, ApprovalEvent, ApprovalState]>([
		[
			"approve before expiry is ignored",
			APPROVED,
			approve(BEFORE),
			APPROVED,
		],
		["deny before expiry is ignored", APPROVED, deny(BEFORE), APPROVED],
		[
			"useItem on an open item marks it used",
			APPROVED,
			useItem(0, BEFORE),
			APPROVED_ONE_LEFT,
		],
		["revoke before expiry", APPROVED, revoke(BEFORE), EXPIRED],
		[
			"revoke with one item left",
			APPROVED_ONE_LEFT,
			revoke(BEFORE),
			EXPIRED,
		],
		["tick before expiry is ignored", APPROVED, tick(BEFORE), APPROVED],
		["approve at expiry", APPROVED, approve(AT), EXPIRED],
		["deny at expiry", APPROVED, deny(AT), EXPIRED],
		["useItem at expiry", APPROVED, useItem(0, AT), EXPIRED],
		["tick at expiry", APPROVED, tick(AT), EXPIRED],
		["approve after expiry", APPROVED, approve(AFTER), EXPIRED],
		["deny after expiry", APPROVED, deny(AFTER), EXPIRED],
		["useItem after expiry", APPROVED, useItem(1, AFTER), EXPIRED],
		["tick after expiry", APPROVED, tick(AFTER), EXPIRED],
		[
			"useItem on the last open item is done",
			APPROVED_ONE_LEFT,
			useItem(1, BEFORE),
			DONE,
		],
		[
			"useItem on a used item is ignored",
			APPROVED_ONE_LEFT,
			useItem(0, BEFORE),
			APPROVED_ONE_LEFT,
		],
		[
			"useItem with an index past the items is ignored",
			APPROVED_ONE_LEFT,
			useItem(5, BEFORE),
			APPROVED_ONE_LEFT,
		],
		[
			"tick before expiry with one item left",
			APPROVED_ONE_LEFT,
			tick(BEFORE),
			APPROVED_ONE_LEFT,
		],
		[
			"useItem at expiry with one item left",
			APPROVED_ONE_LEFT,
			useItem(1, AT),
			EXPIRED,
		],
	])("%s", (_label, state, event, expected) => {
		expect(transition(state, event, ITEM_COUNT)).toEqual(expected);
	});

	it("does not mutate the items it was given", () => {
		const items: ApprovalState = {
			kind: "approved",
			expiresAt: EXPIRES_AT,
			items: ["open", "open"],
		};
		transition(items, useItem(0, BEFORE), ITEM_COUNT);
		expect(items).toEqual(APPROVED);
	});
});

const TERMINAL: [string, ApprovalState][] = [
	["denied", DENIED],
	["expired", EXPIRED],
	["done", DONE],
];

const TERMINAL_EVENTS: [string, ApprovalEvent][] = [
	["approve", approve(0)],
	["deny", deny(0)],
	["useItem", useItem(0, 0)],
	["tick", tick(0)],
	["revoke", revoke(0)],
];

describe("transition: terminal states", () => {
	const rows = TERMINAL.flatMap(([stateLabel, state]) =>
		Object.entries(TIMES).flatMap(([timeLabel, now]) =>
			TERMINAL_EVENTS.map(
				([eventLabel, event]): [
					string,
					ApprovalState,
					ApprovalEvent,
				] => [
					`${stateLabel} + ${eventLabel} ${timeLabel} expiry`,
					state,
					{ ...event, now },
				]
			)
		)
	);

	it.each(rows)("%s stays put", (_label, state, event) => {
		expect(transition(state, event, ITEM_COUNT)).toBe(state);
	});
});
