// The approval flow as a pure state machine: no Convex, no clock, no I/O. The
// caller passes `now` in each event and the number of items the approval
// covers. A pending approval expires at `expiresAt`. An approved one expires at
// the same time while any item is still open; once every item is used it is
// done. From expiry on, every event expires it, unless it is already settled.
// A revoke (the CLI session ended) expires a pending or approved one at once.
import { machine } from "@j-os/machine";

export type ItemStatus = "open" | "used";

export type ApprovalState =
	| { kind: "pending"; expiresAt: number }
	| { kind: "approved"; expiresAt: number; items: ItemStatus[] }
	| { kind: "denied" }
	| { kind: "expired" }
	| { kind: "done" };

export type ApprovalEvent =
	| { type: "approve"; now: number }
	| { type: "deny"; now: number }
	| { type: "useItem"; index: number; now: number }
	| { type: "revoke"; now: number }
	| { type: "tick"; now: number };

type Pending = Extract<ApprovalState, { kind: "pending" }>;
type Approved = Extract<ApprovalState, { kind: "approved" }>;

/** An approval with no items has nothing left to use, so it is done at once. */
function approved(expiresAt: number, itemCount: number): ApprovalState {
	if (itemCount === 0) return { kind: "done" };
	const items = Array.from({ length: itemCount }, (): ItemStatus => "open");
	return { kind: "approved", expiresAt, items };
}

function expire(): ApprovalState {
	return { kind: "expired" };
}

/** From expiry on, a pending approval can only expire. */
function isLate(state: Pending | Approved, event: { now: number }): boolean {
	return event.now >= state.expiresAt;
}

/** An approved one expires only while an item is still to be used. */
function isLateWithOpenItem(state: Approved, event: { now: number }): boolean {
	return isLate(state, event) && state.items.includes("open");
}

function approveWhilePending(
	state: Pending,
	event: { now: number },
	itemCount: number
): ApprovalState {
	if (isLate(state, event)) return expire();
	return approved(state.expiresAt, itemCount);
}

function denyWhilePending(
	state: Pending,
	event: { now: number }
): ApprovalState {
	if (isLate(state, event)) return expire();
	return { kind: "denied" };
}

/** A pending approval that nothing settles: it stays, or expires once late. */
function holdWhilePending(
	state: Pending,
	event: { now: number }
): ApprovalState {
	if (isLate(state, event)) return expire();
	return state;
}

/** An approved one expires once late while an item is still open. */
function expireIfLateWithOpenItem(
	state: Approved,
	event: { now: number }
): ApprovalState {
	if (isLateWithOpenItem(state, event)) return expire();
	return state;
}

function useItemWhileApproved(
	state: Approved,
	event: { index: number; now: number }
): ApprovalState {
	if (isLateWithOpenItem(state, event)) return expire();
	if (state.items[event.index] !== "open") return state;
	const items = state.items.map((item, index): ItemStatus =>
		index === event.index ? "used" : item
	);
	if (!items.includes("open")) return { kind: "done" };
	return { kind: "approved", expiresAt: state.expiresAt, items };
}

const approvalMachine = machine<ApprovalState, ApprovalEvent, number>({
	name: "approval",
}).on({
	pending: {
		approve: approveWhilePending,
		deny: denyWhilePending,
		useItem: holdWhilePending,
		revoke: expire,
		tick: holdWhilePending,
	},
	approved: {
		approve: expireIfLateWithOpenItem,
		deny: expireIfLateWithOpenItem,
		useItem: useItemWhileApproved,
		revoke: expire,
		tick: expireIfLateWithOpenItem,
	},
	denied: "ignore",
	expired: "ignore",
	done: "ignore",
});

/** The next state for `state` after `event`. Terminal states return the same object. */
export const transition = approvalMachine.transition;
