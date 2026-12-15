import type { ConvexClient } from "convex/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../../convex/_generated/api";

import {
	LINGER_TTL,
	MAX_KEPT,
	PREFETCH_TTL,
	bindQueryKeeper,
	keptCount,
	prefetch,
	prefetchSpec,
	releaseAll,
	retain,
	setKeeperActive,
	whenAnswered,
} from "./queryKeeper.ts";

function fakeClient() {
	const unsubscribes: ReturnType<typeof vi.fn>[] = [];
	const handlers: { result: () => void; error: () => void }[] = [];
	const onUpdate = vi.fn(
		(
			_query: unknown,
			_args: unknown,
			result: () => void,
			error: () => void
		) => {
			handlers.push({ result, error });
			const unsub = vi.fn();
			unsubscribes.push(unsub);
			return unsub;
		}
	);
	return {
		client: { disabled: false, onUpdate } as unknown as ConvexClient,
		onUpdate,
		unsubscribes,
		handlers,
	};
}

/** Whether `promise` has settled after a microtask. */
async function settles(promise: Promise<void>): Promise<boolean> {
	let hasSettled = false;
	void promise.then(() => {
		hasSettled = true;
	});
	await Promise.resolve();
	return hasSettled;
}

describe("queryKeeper", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		setKeeperActive(true);
	});
	afterEach(() => {
		setKeeperActive(false);
		bindQueryKeeper(undefined);
		vi.useRealTimers();
	});

	it("prefetchSpec subscribes the spec's query with the row's args", () => {
		const fake = fakeClient();
		bindQueryKeeper(fake.client);
		prefetchSpec(
			{
				query: api.events.listEventAttendees,
				args: (eventId: string) => ({ eventId: eventId as never }),
			},
			"e1"
		);
		expect(fake.onUpdate).toHaveBeenCalledWith(
			api.events.listEventAttendees,
			{ eventId: "e1" },
			expect.any(Function),
			expect.any(Function)
		);
		vi.advanceTimersByTime(PREFETCH_TTL);
		expect(keptCount()).toBe(0);
	});

	it("is a no-op with no bound client", () => {
		retain(api.events.listEvents, {}, LINGER_TTL);
		expect(keptCount()).toBe(0);
	});

	it("ignores retain while inactive", () => {
		const fake = fakeClient();
		bindQueryKeeper(fake.client);
		setKeeperActive(false);
		retain(api.events.listEvents, {}, LINGER_TTL);
		expect(fake.onUpdate).not.toHaveBeenCalled();
		expect(keptCount()).toBe(0);
	});

	it("going inactive releases everything held", () => {
		const fake = fakeClient();
		bindQueryKeeper(fake.client);
		retain(api.events.listEvents, {}, LINGER_TTL);
		setKeeperActive(false);
		expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1);
		expect(keptCount()).toBe(0);
	});

	it("subscribes once per key and releases after the ttl", () => {
		const fake = fakeClient();
		bindQueryKeeper(fake.client);
		retain(api.events.listEvents, {}, LINGER_TTL);
		retain(api.events.listEvents, {}, LINGER_TTL);
		expect(fake.onUpdate).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(LINGER_TTL);
		expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1);
		expect(keptCount()).toBe(0);
	});

	it("a second retain extends the hold, never shortens it", () => {
		const fake = fakeClient();
		bindQueryKeeper(fake.client);
		retain(api.events.listEvents, {}, LINGER_TTL);
		prefetch(api.events.listEvents, {});
		vi.advanceTimersByTime(PREFETCH_TTL);
		expect(fake.unsubscribes[0]).not.toHaveBeenCalled();
		vi.advanceTimersByTime(LINGER_TTL - PREFETCH_TTL);
		expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1);
	});

	it("different args are different keys", () => {
		const fake = fakeClient();
		bindQueryKeeper(fake.client);
		retain(
			api.inventory.listItemsByType,
			{ typeId: "a" as never },
			LINGER_TTL
		);
		retain(
			api.inventory.listItemsByType,
			{ typeId: "b" as never },
			LINGER_TTL
		);
		expect(fake.onUpdate).toHaveBeenCalledTimes(2);
	});

	it("releases the least recently retained key past MAX_KEPT", () => {
		const fake = fakeClient();
		bindQueryKeeper(fake.client);
		for (let index = 0; index <= MAX_KEPT; index++)
			retain(
				api.inventory.listItemsByType,
				{ typeId: String(index) as never },
				LINGER_TTL
			);
		expect(keptCount()).toBe(MAX_KEPT);
		expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1);
	});

	it("releaseAll and rebinding drop every subscription", () => {
		const fake = fakeClient();
		bindQueryKeeper(fake.client);
		retain(api.events.listEvents, {}, LINGER_TTL);
		releaseAll();
		expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1);
		retain(api.events.listEvents, {}, LINGER_TTL);
		bindQueryKeeper(undefined);
		expect(fake.unsubscribes[1]).toHaveBeenCalledTimes(1);
	});

	it("skips a disabled client", () => {
		const fake = fakeClient();
		(fake.client as unknown as { disabled: boolean }).disabled = true;
		bindQueryKeeper(fake.client);
		retain(api.events.listEvents, {}, LINGER_TTL);
		expect(fake.onUpdate).not.toHaveBeenCalled();
	});

	it("whenAnswered stays pending until the result arrives", async () => {
		const fake = fakeClient();
		bindQueryKeeper(fake.client);
		prefetch(api.events.listEvents, {});
		const answered = whenAnswered(api.events.listEvents, {});
		expect(await settles(answered)).toBe(false);
		fake.handlers[0].result();
		expect(await settles(answered)).toBe(true);
	});

	it("whenAnswered resolves when the query fails", async () => {
		const fake = fakeClient();
		bindQueryKeeper(fake.client);
		prefetch(api.events.listEvents, {});
		const answered = whenAnswered(api.events.listEvents, {});
		fake.handlers[0].error();
		expect(await settles(answered)).toBe(true);
	});

	it("whenAnswered resolves when the entry is released", async () => {
		const fake = fakeClient();
		bindQueryKeeper(fake.client);
		prefetch(api.events.listEvents, {});
		const answered = whenAnswered(api.events.listEvents, {});
		releaseAll();
		expect(await settles(answered)).toBe(true);
	});

	it("whenAnswered resolves at once for a query the keeper does not hold", async () => {
		const fake = fakeClient();
		bindQueryKeeper(fake.client);
		expect(await settles(whenAnswered(api.events.listEvents, {}))).toBe(
			true
		);
	});

	it("a re-retain keeps the answer still pending", async () => {
		const fake = fakeClient();
		bindQueryKeeper(fake.client);
		prefetch(api.events.listEvents, {});
		const answered = whenAnswered(api.events.listEvents, {});
		prefetch(api.events.listEvents, {});
		expect(await settles(answered)).toBe(false);
		fake.handlers[0].result();
		expect(await settles(answered)).toBe(true);
	});
});
