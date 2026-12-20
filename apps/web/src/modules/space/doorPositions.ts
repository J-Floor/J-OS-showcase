import { useAction } from "convex-solidjs";
import { type Result, err, ok } from "neverthrow";
import {
	createEffect,
	createMemo,
	createSignal,
	on,
	onCleanup,
	type Accessor,
	untrack,
} from "solid-js";

import { api } from "../../../convex/_generated/api";
import {
	canLock,
	FRESH_MIN_AGE_MS,
	type LockSlot,
} from "../../../convex/lib/doorLocks.ts";
import { type DoorPosition } from "../../../convex/lib/doorProvider.ts";
import { type DoorError } from "../../../convex/lib/errors/door.ts";
import { type ClientError, call } from "../../lib/call.ts";
import { createVisiblePoll } from "../../lib/createVisiblePoll.ts";
import { LOCK_SLOTS } from "../../shared/doors/lockSlots.ts";

import { PROVIDER_NOT_CONFIGURED_CODE } from "./doorCopy.ts";

const POSITION_POLL_MS = 30_000;
const KEPT_AFTER_SUCCESS_MS = 60_000;
/** The waits before a failed read's retries, one per failure in a row. After
 *  the last one the card reads again only on the poll. */
const FIRST_RETRY_MS = 5_000;
const SECOND_RETRY_MS = 10_000;
const THIRD_RETRY_MS = 20_000;
const RETRY_WAITS_MS = [
	FIRST_RETRY_MS,
	SECOND_RETRY_MS,
	THIRD_RETRY_MS,
] as const;
/** The readings a failed read keeps with no time limit, by the refusal the
 *  read carried; a refusal not listed keeps the reading. The server's
 *  `DoorProviderFailed` refusal means it will not answer `offline` any more
 *  (see `doorPosition`), so an offline lock becomes unknown. */
const KEPT_WITHOUT_LIMIT: Partial<
	Record<DoorReading, Record<string, DoorReading>>
> = {
	"no-provider": {},
	offline: { DoorProviderFailed: "unknown" },
};
/** Refusals a retry cannot change: no access, or no position for this door. */
const UNCHANGING_REFUSALS: ReadonlySet<string> = new Set<DoorError["type"]>([
	"DoorPositionNotShown",
	"DoorPositionNotAvailable",
]);

/** A bolt's last reading: its position, or that this backend has no door
 *  provider. */
export type DoorReading = DoorPosition | "no-provider";

/** One door's last reading, and when it last came from a successful read. */
export type DoorRecord = { reading: DoorReading; succeededAt: number };

/** The doors whose bolt can be read: the ones that can lock. */
export const LOCKABLE_SLOTS = LOCK_SLOTS.filter(({ slot }) =>
	canLock(slot)
).map(({ slot }) => slot);

/** The reading a failed read leaves. A backend with no provider keeps its
 *  reading. An offline lock keeps it too, unless the failure is the server's
 *  refusal to say offline any more (`DoorProviderFailed`): then it is unknown.
 *  A position is kept for a minute after its last success, since somebody may
 *  have moved the bolt since, and a clock that jumped back counts as expired.
 *  Anything else is unknown, so both buttons show. */
export function readingAfterFailure(
	record: DoorRecord | undefined,
	now: number,
	failureCode: string
): DoorReading {
	if (record === undefined) return "unknown";
	const { reading, succeededAt } = record;
	const kept = KEPT_WITHOUT_LIMIT[reading];
	if (kept !== undefined) return kept[failureCode] ?? reading;
	const isPosition = reading === "locked" || reading === "unlocked";
	const elapsed = now - succeededAt;
	if (isPosition && elapsed >= 0 && elapsed < KEPT_AFTER_SUCCESS_MS)
		return reading;
	return "unknown";
}

/** The doors with a re-check in flight or waiting. */
function createCheckingSet() {
	const [checking, setChecking] = createSignal<ReadonlySet<LockSlot>>(
		new Set()
	);
	return {
		has: (slot: LockSlot): boolean => checking().has(slot),
		start(slot: LockSlot) {
			setChecking((current) => new Set(current).add(slot));
		},
		stop(slot: LockSlot) {
			setChecking((current) => {
				const next = new Set(current);
				next.delete(slot);
				return next;
			});
		},
	};
}

/** Each door's one timer at a time, cleared when the owner is disposed. */
function createDoorTimers() {
	const timers = new Map<LockSlot, ReturnType<typeof setTimeout>>();
	onCleanup(() => {
		for (const timer of timers.values()) clearTimeout(timer);
	});
	function cancel(slot: LockSlot) {
		clearTimeout(timers.get(slot));
		timers.delete(slot);
	}
	return {
		has: (slot: LockSlot): boolean => timers.has(slot),
		cancel,
		schedule(slot: LockSlot, wait: number, run: () => void) {
			cancel(slot);
			timers.set(
				slot,
				setTimeout(() => {
					timers.delete(slot);
					run();
				}, wait)
			);
		},
	};
}

/** Numbers each door's reads; a read landing under an older number than the
 *  door's newest is dropped. */
function createReadNumbers() {
	const numbers = new Map<LockSlot, number>();
	return {
		next(slot: LockSlot): number {
			const id = (numbers.get(slot) ?? 0) + 1;
			numbers.set(slot, id);
			return id;
		},
		isCurrent: (slot: LockSlot, id: number): boolean =>
			numbers.get(slot) === id,
	};
}

/** A failed read's routine retries, per door: the waits of `RETRY_WAITS_MS`
 *  after each failure in a row, then none until the poll. A success starts the
 *  waits over. A tab in the background skips a retry: the visible poll reads
 *  again when the tab comes back. */
function createRetries(readRoutine: (slot: LockSlot) => void) {
	const timers = createDoorTimers();
	const failures = new Map<LockSlot, number>();
	return {
		cancel: timers.cancel,
		/** Forgets the failures of `slot`: a success. */
		forget(slot: LockSlot) {
			failures.delete(slot);
		},
		/** Drops a waiting retry and the failures of `slot`: a reset. */
		reset(slot: LockSlot) {
			timers.cancel(slot);
			failures.delete(slot);
		},
		/** Schedules the next retry after a failed read, unless the refusal
		 *  cannot change or the waits are used up. */
		failed(slot: LockSlot, isRetryable: boolean) {
			const count = failures.get(slot) ?? 0;
			failures.set(slot, count + 1);
			const wait = RETRY_WAITS_MS.at(count);
			if (!isRetryable || wait === undefined) return;
			timers.schedule(slot, wait, () => {
				if (document.visibilityState !== "visible") return;
				readRoutine(slot);
			});
		},
	};
}

/** Each lockable door's record: its last reading and when it last succeeded.
 *  A failed read keeps what `readingAfterFailure` says. A position kept after
 *  a failure is due to expire at its success plus `KEPT_AFTER_SUCCESS_MS`,
 *  whether or not another failure comes first: a timer per door does it, and
 *  a success, a forget (reset, disable) or disposal clears it. */
function createRecords() {
	const [records, setRecords] = createSignal<
		Partial<Record<LockSlot, DoorRecord>>
	>({});
	const expiries = createDoorTimers();
	function set(slot: LockSlot, record: DoorRecord | undefined) {
		setRecords((current) => ({ ...current, [slot]: record }));
	}
	/** Turns a kept position unknown at its expiry, unless it has since been
	 *  replaced by a newer record. */
	function expireAt(slot: LockSlot, record: DoorRecord) {
		const wait = record.succeededAt + KEPT_AFTER_SUCCESS_MS - Date.now();
		expiries.schedule(slot, wait, () => {
			const current = untrack(records)[slot];
			if (current?.succeededAt !== record.succeededAt) return;
			if (current.reading !== "locked" && current.reading !== "unlocked")
				return;
			set(slot, { reading: "unknown", succeededAt: record.succeededAt });
		});
	}
	return {
		/** Absent = not read yet, or forgotten. */
		position: (slot: LockSlot): DoorReading | undefined =>
			records()[slot]?.reading,
		/** A successful read always wins over what was there. */
		land(slot: LockSlot, reading: DoorReading) {
			expiries.cancel(slot);
			set(slot, { reading, succeededAt: Date.now() });
		},
		fail(slot: LockSlot, failureCode: string) {
			const record = records()[slot];
			const next: DoorRecord = {
				reading: readingAfterFailure(record, Date.now(), failureCode),
				succeededAt: record?.succeededAt ?? Date.now(),
			};
			set(slot, next);
			if (next.reading === "locked" || next.reading === "unlocked")
				expireAt(slot, next);
			else expiries.cancel(slot);
		},
		forget(slot: LockSlot) {
			expiries.cancel(slot);
			set(slot, undefined);
		},
	};
}

/** One server read of a door's bolt. A backend with no door provider is a
 *  reading (`no-provider`); any other failure is an error, which leaves the
 *  last reading to `readingAfterFailure`. */
async function fetchPosition(
	read: {
		mutateAsync: (args: {
			lock: LockSlot;
			fresh?: boolean;
		}) => Promise<DoorPosition>;
	},
	slot: LockSlot,
	isFresh: boolean
): Promise<Result<DoorReading, ClientError>> {
	const result = await call(
		read.mutateAsync(
			isFresh ? { lock: slot, fresh: isFresh } : { lock: slot }
		),
		"Could not read the door."
	);
	if (result.isOk()) return ok(result.value);
	return result.error.code === PROVIDER_NOT_CONFIGURED_CODE
		? ok("no-provider")
		: err(result.error);
}

/** Reads every lockable door once when `enabled` turns true, then every
 *  `POSITION_POLL_MS` and on a tab becoming visible, until it turns false,
 *  when `onDisable` drops what was read. The first read is fresh, since the
 *  server's routine cache is older than a state shown for the first time may
 *  be, and skips a door an action's status holds. */
function createPositionPoll(
	enabled: Accessor<boolean>,
	poll: {
		readSlot: (slot: LockSlot, isFresh: boolean) => void;
		hasStatus: (slot: LockSlot) => boolean;
		onDisable: () => void;
	}
) {
	function readFirst() {
		for (const slot of LOCKABLE_SLOTS)
			if (!poll.hasStatus(slot)) poll.readSlot(slot, true);
	}
	function readAll() {
		for (const slot of LOCKABLE_SLOTS) poll.readSlot(slot, false);
	}
	/** `enabled` may be a plain function over a document that updates often;
	 *  the memo lets the effect run only on a real true/false change. */
	const isEnabled = createMemo(() => enabled());
	createEffect(
		on(isEnabled, (isOn) => {
			if (!isOn) {
				poll.onDisable();
				return;
			}
			readFirst();
			createVisiblePoll(readAll, POSITION_POLL_MS);
		})
	);
}

/**
 * Where each lockable door's bolt is, read from the server: once when
 * `enabled` turns true (a fresh read, so the first state shown is never
 * older than `FRESH_MIN_AGE_MS`), every 30s and on a tab becoming visible while it
 * stays true, and fresh on demand.
 *
 * `hasStatus` says whether an action's status holds a door. A routine read is
 * skipped then: it could catch the bolt before it moved, and the post-hold
 * fresh read would be served that stale row.
 */
export function createDoorPositions(options: {
	enabled: Accessor<boolean>;
	hasStatus: (slot: LockSlot) => boolean;
}) {
	const read = useAction(api.doorActions.doorPosition);
	const records = createRecords();
	const checking = createCheckingSet();
	const reads = createReadNumbers();
	/** When each door's fresh read was sent, or landed in motion. */
	const freshSentAt = new Map<LockSlot, number>();
	const freshTimers = createDoorTimers();
	/** Separate from the fresh reads, so "Check again" still reads at once. */
	const retries = createRetries((slot) => void readPosition(slot, false));
	let isDisposed = false;
	onCleanup(() => (isDisposed = true));

	/** Reads a lockable door's position. Only the newest read of a door lands,
	 *  and a routine read is skipped while a re-check or an action holds the
	 *  door. Any read in flight cancels a waiting retry: a failure of this one
	 *  schedules its own. */
	async function readPosition(slot: LockSlot, isFresh: boolean) {
		if (!isFresh && (checking.has(slot) || options.hasStatus(slot))) return;
		const id = reads.next(slot);
		retries.cancel(slot);
		if (isFresh) {
			freshSentAt.set(slot, Date.now());
			checking.start(slot);
		}
		const result = await fetchPosition(read, slot, isFresh);
		if (isDisposed || !reads.isCurrent(slot, id)) return;
		if (result.isErr()) {
			records.fail(slot, result.error.code);
			checking.stop(slot);
			retries.failed(slot, !UNCHANGING_REFUSALS.has(result.error.code));
			return;
		}
		records.land(slot, result.value);
		retries.forget(slot);
		checking.stop(slot);
		if (result.value !== "unlocking" && result.value !== "locking") return;

		freshSentAt.set(slot, Date.now());
		recheck(slot);
	}

	/** A fresh read now, or, when the last one went out under
	 *  `FRESH_MIN_AGE_MS` ago, one read when that time is up. A call while a
	 *  read is in flight or waiting does nothing. */
	function recheck(slot: LockSlot) {
		if (checking.has(slot) || freshTimers.has(slot)) return;
		retries.cancel(slot);
		const wait =
			(freshSentAt.get(slot) ?? -Infinity) +
			FRESH_MIN_AGE_MS -
			Date.now();
		if (wait <= 0) {
			void readPosition(slot, true);
			return;
		}
		reads.next(slot);
		checking.start(slot);
		freshTimers.schedule(slot, wait, () => {
			void readPosition(slot, true);
		});
	}

	/** Forgets the reading and drops any read in flight or waiting, for an
	 *  action about to move the bolt. A failed read after this is unknown at
	 *  once, as there is no last reading to keep. */
	function reset(slot: LockSlot) {
		reads.next(slot);
		freshTimers.cancel(slot);
		retries.reset(slot);
		records.forget(slot);
		checking.stop(slot);
	}

	// A reading never outlives the card that showed it: disable resets each door.
	createPositionPoll(options.enabled, {
		readSlot: (slot, isFresh) => {
			void readPosition(slot, isFresh);
		},
		hasStatus: options.hasStatus,
		onDisable: () => {
			for (const slot of LOCKABLE_SLOTS) reset(slot);
		},
	});

	return {
		/** The bolt's last reading; `undefined` until one lands. */
		position: records.position,
		/** Whether a re-check of the door is in flight or waiting. */
		isChecking: (slot: LockSlot): boolean => checking.has(slot),
		recheck,
		readFresh: (slot: LockSlot) => {
			void readPosition(slot, true);
		},
		reset,
	};
}
