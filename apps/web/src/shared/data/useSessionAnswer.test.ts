// @vitest-environment happy-dom
import { cleanup, renderHook } from "@solidjs/testing-library";
import { createStore, reconcile } from "solid-js/store";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { authClient } from "../../lib/auth.ts";

import { SESSION_RETRY_MS, useSessionAnswer } from "./useSessionAnswer.ts";

type Session = ReturnType<ReturnType<typeof authClient.useSession>>;

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

function answerTo(first: object) {
	const refetch = vi.fn(() => Promise.resolve());
	function sessionOf(fields: object) {
		return {
			data: null,
			error: null,
			isPending: false,
			isRefetching: false,
			refetch,
			...fields,
		} as unknown as Session;
	}
	const [store, setStore] = createStore({ value: sessionOf(first) });
	const { result } = renderHook(() => useSessionAnswer(() => store.value));
	return {
		result,
		refetch,
		update: (fields: object) => {
			setStore("value", reconcile(sessionOf(fields)));
		},
	};
}

const networkFailure = { error: new TypeError("Failed to fetch") };

test("a network failure stays pending and is asked again until answered", () => {
	const { result, refetch, update } = answerTo(networkFailure);
	expect(result.isPending()).toBe(true);
	vi.advanceTimersByTime(SESSION_RETRY_MS);
	expect(refetch).toHaveBeenCalledTimes(1);
	update({ isPending: true });
	expect(result.isPending()).toBe(true);
	update(networkFailure);
	vi.advanceTimersByTime(SESSION_RETRY_MS);
	expect(refetch).toHaveBeenCalledTimes(2);
	update({ data: { user: { id: "person-1" } } });
	expect(result.isPending()).toBe(false);
});

test.each([
	["signed out", {}],
	["an HTTP error", { error: { status: 500 } }],
	[
		"a failed refetch of a known session",
		{ ...networkFailure, data: { user: { id: "person-1" } } },
	],
])("%s is an answer", (_name, fields) => {
	const { result, refetch } = answerTo(fields);
	expect(result.isPending()).toBe(false);
	vi.advanceTimersByTime(SESSION_RETRY_MS);
	expect(refetch).not.toHaveBeenCalled();
});

test("the retry stops when the gate goes", () => {
	const { refetch } = answerTo(networkFailure);
	cleanup();
	vi.advanceTimersByTime(SESSION_RETRY_MS);
	expect(refetch).not.toHaveBeenCalled();
});
