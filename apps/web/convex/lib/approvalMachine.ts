// The approval flow as a pure state machine: no Convex, no clock, no I/O. The
// caller passes `now` in each event and the number of items the approval
// covers. A pending approval expires at `expiresAt`. An approved one expires at
// the same time while any item is still open; once every item is used it is
// done. From expiry on, every event expires it, unless it is already settled.
// A revoke (the CLI session ended) expires a pending or approved one at once.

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

/** An approval with no items has nothing left to use, so it is done at once. */
function approved(expiresAt: number, itemCount: number): ApprovalState {
	if (itemCount === 0) return { kind: "done" };
	const items = Array.from({ length: itemCount }, (): ItemStatus => "open");
	return { kind: "approved", expiresAt, items };
}

function nextPending(
	state: Extract<ApprovalState, { kind: "pending" }>,
	event: ApprovalEvent,
	itemCount: number
): ApprovalState {
	if (event.now >= state.expiresAt || event.type === "revoke")
		return { kind: "expired" };
	if (event.type === "approve") return approved(state.expiresAt, itemCount);
	if (event.type === "deny") return { kind: "denied" };
	return state;
}

function nextApproved(
	state: Extract<ApprovalState, { kind: "approved" }>,
	event: ApprovalEvent
): ApprovalState {
	if (
		(event.now >= state.expiresAt && state.items.includes("open")) ||
		event.type === "revoke"
	)
		return { kind: "expired" };
	if (event.type !== "useItem" || state.items[event.index] !== "open")
		return state;
	const items = state.items.map((item, index): ItemStatus =>
		index === event.index ? "used" : item
	);
	if (!items.includes("open")) return { kind: "done" };
	return { kind: "approved", expiresAt: state.expiresAt, items };
}

/** The next state for `state` after `event`. Terminal states return the same object. */
export function transition(
	state: ApprovalState,
	event: ApprovalEvent,
	itemCount: number
): ApprovalState {
	switch (state.kind) {
		case "pending":
			return nextPending(state, event, itemCount);
		case "approved":
			return nextApproved(state, event);
		case "denied":
		case "expired":
		case "done":
			return state;
	}
}
