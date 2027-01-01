import { cleanup } from "@solidjs/testing-library";
import type { convexTest } from "convex-test";
import { afterEach, vi } from "vitest";

import type { Id } from "../convex/_generated/dataModel";
import { normalizeEmail } from "../convex/lib/emailAddress.ts";
import { linkLogin } from "../convex/lib/linkLogin.ts";

import "./toBeRefusedAs.ts";
import {
	RefusedEventSource,
	RefusedWebSocket,
	RefusedXMLHttpRequest,
	refuseFetch,
} from "./networkGuard.ts";

// Web tests never reach the network. This file runs before every test file, and
// the guard is put back after every test, so a test that replaces fetch or a
// socket class does not leave the real one in place. A test that needs a
// response stubs the call itself (see networkGuard.ts).
function installNetworkGuard() {
	globalThis.fetch = refuseFetch;
	globalThis.WebSocket = RefusedWebSocket as unknown as typeof WebSocket;
	globalThis.EventSource =
		RefusedEventSource as unknown as typeof EventSource;
	globalThis.XMLHttpRequest =
		RefusedXMLHttpRequest as unknown as typeof XMLHttpRequest;
}
installNetworkGuard();

// @solidjs/testing-library registers afterEach(cleanup) at import time, which
// a cached module under isolate: false never does again. Register it here, per
// file. Tests that write document.body directly leave nodes behind; clear them.
// Convex tests run under edge-runtime, which has no document.
afterEach(() => {
	if (typeof document === "undefined") return;
	cleanup();
	document.body.replaceChildren();
});

// convex-test arms each scheduled job with `setTimeout(scheduledTime - now)`.
// Node fires any delay past its 32-bit limit (~24.8 days) after 1 ms, so a
// guest's 30-day window job ran at once, in the middle of whichever test came
// next. A job that far out never comes due during a test: arm nothing.
//
// Under `isolate: false`, this setup file runs once per test file in a shared
// worker: stash the real `setTimeout` once so re-runs never wrap a faked timer
// or stack wrappers, and restore real timers after every test so a leaked
// `vi.useFakeTimers()` cannot hang later tests in the same worker.
const NATIVE_SET_TIMEOUT = Symbol.for("j-os.nativeSetTimeout");
const MAX_TIMER_MS = 2 ** 31 - 1;
const realSetTimeout =
	(Reflect.get(globalThis, NATIVE_SET_TIMEOUT) as
		| typeof setTimeout
		| undefined) ?? globalThis.setTimeout;
Reflect.set(globalThis, NATIVE_SET_TIMEOUT, realSetTimeout);
function guardedSetTimeout(
	handler: TimerHandler,
	timeout?: number,
	...args: unknown[]
) {
	const isTooFar = timeout !== undefined && timeout > MAX_TIMER_MS;
	return realSetTimeout(
		isTooFar ? () => {} : handler,
		isTooFar ? MAX_TIMER_MS : timeout,
		...(isTooFar ? [] : args)
	);
}
function installTimeoutGuard() {
	globalThis.setTimeout = guardedSetTimeout as unknown as typeof setTimeout;
}
installTimeoutGuard();

afterEach(() => {
	vi.useRealTimers();
	installTimeoutGuard();
	installNetworkGuard();
});

// A job convex-test has not finished when its test ends runs later, in some
// other test, against that test's `fetch` stub and env: decide()'s approval
// emails once landed in a submitApplication test's captured emails. So every
// backend a test creates is closed when the test ends: jobs still waiting are
// cancelled, running ones are awaited, until none is left.
type Backend = ReturnType<typeof convexTest>;
const { openBackends } = vi.hoisted(() => ({
	openBackends: new Set<Backend>(),
}));
// A real sign-in links the person holding the address to the login
// (`lib/linkLogin`). Tests sign in by email, so the harness does
// the same before each call: a login per address, linked to its holder. Each
// link is a transaction of its own, so it runs once per address and backend.
function signedInByEmail(backend: Backend) {
	const withIdentity = backend.withIdentity.bind(backend);
	const linked = new Set<string>();
	return (identity: Parameters<Backend["withIdentity"]>[0]) => {
		if (identity.subject !== undefined || identity.email === undefined)
			return withIdentity(identity);
		const email = normalizeEmail(identity.email);
		const subject = `test-login:${email}`;
		const accessor = withIdentity({ ...identity, subject });
		async function link() {
			if (linked.has(email)) return;
			await backend.run(async (context) => {
				// The harness backend has no schema type; the rule is typed here.
				const outcome = await linkLogin(context, {
					_id: subject,
					email,
				});
				if (outcome === "linked" || outcome === "unchanged")
					linked.add(email);
			});
		}
		return {
			...accessor,
			query: async (...args) => (await link(), accessor.query(...args)),
			mutation: async (...args) => (
				await link(),
				accessor.mutation(...args)
			),
			action: async (...args) => (await link(), accessor.action(...args)),
		} as typeof accessor;
	};
}

vi.mock("convex-test", async (importOriginal) => {
	const actual = await importOriginal<typeof import("convex-test")>();
	function trackedConvexTest(...args: Parameters<typeof convexTest>) {
		const backend = actual.convexTest(...args);
		openBackends.add(backend);
		backend.withIdentity = signedInByEmail(backend);
		return backend;
	}
	return { ...actual, convexTest: trackedConvexTest };
});

async function settleScheduledJobs(backend: Backend) {
	let running: number;
	do {
		await backend.finishInProgressScheduledFunctions();
		running = await backend.run(async (context) => {
			const waiting: Id<"_scheduled_functions">[] = [];
			let inProgress = 0;
			for await (const job of context.db.system.query(
				"_scheduled_functions"
			)) {
				if (job.state.kind === "pending") waiting.push(job._id);
				if (job.state.kind === "inProgress") inProgress += 1;
			}
			for (const id of waiting) await context.scheduler.cancel(id);
			return inProgress;
		});
	} while (running > 0);
}

afterEach(async () => {
	const backends = [...openBackends];
	openBackends.clear();
	for (const backend of backends) await settleScheduledJobs(backend);
});

// jsdom lacks these; ark-ui machines and the design-system table touch them.
// Edge-runtime suites have no DOM, so there is nothing to fill in.
if (typeof Element !== "undefined") {
	if (!("ResizeObserver" in globalThis)) {
		globalThis.ResizeObserver = class {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
	}
	if (!Reflect.has(Element.prototype, "scrollTo")) {
		Element.prototype.scrollTo = () => {};
	}
	if (!Reflect.has(Element.prototype, "hasPointerCapture")) {
		Element.prototype.hasPointerCapture = () => false;
	}
}

// See packages/design-system/vitest.setup.ts: design-system tables and sheets
// defer their bodies by one paint; tests assert synchronously.
//
// DOM suites only. The Convex suites run under edge-runtime, where importing
// the design-system barrel crashes (Solid's web runtime needs `window`), so
// they must never load it.
if (typeof document !== "undefined") {
	// The Deferred module alone: the barrel would load every component for one flag.
	const { setDeferredImmediate } =
		await import("@j-os/design-system/testing/deferred");
	setDeferredImmediate(true);
}
