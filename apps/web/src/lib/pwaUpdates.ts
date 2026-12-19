import { batch, createSignal } from "solid-js";

import { markUpdateBoot } from "./updateBoot.ts";
import {
	transitionUpdate,
	remainingHold,
	type UpdateEvent,
	type UpdateState,
} from "./updateMachine.ts";
import {
	readPrecacheProgress,
	UPDATE_CHANNEL,
	type UpdateProgress,
} from "./updateProgress.ts";

/** Minimal shape of `document` this module needs: enough to listen for
 * visibility changes and read the current state. A real `EventTarget` (or
 * `document` itself) satisfies this without jsdom. */
type PwaUpdatesDocument = Pick<
	EventTarget,
	"addEventListener" | "removeEventListener"
> & {
	visibilityState: DocumentVisibilityState;
};

type StartPwaUpdateChecksDeps = {
	doc?: PwaUpdatesDocument;
	isOnline?: () => boolean;
};

const CHECK_INTERVAL_MS = 3_600_000;

let checkNow: (() => Promise<boolean>) | undefined;

/**
 * Checks for a new build right away, on the registration that
 * {@link startPwaUpdateChecks} received. The error boundaries call it: a
 * stale bundle calling a renamed Convex function only sees "Server Error",
 * and a new build, if one is waiting, reloads the page through
 * {@link startReloadOnUpdate}.
 *
 * Reports whether a worker is installing when the check settles.
 * Resolves to false immediately when offline or unregistered.
 */
export function checkForUpdateNow(): Promise<boolean> {
	return checkNow?.() ?? Promise.resolve(false);
}

/**
 * Keeps a registered service worker's update check alive for as long as the
 * PWA stays open. `vite-plugin-pwa` (with `registerType: 'autoUpdate'`) only
 * checks `sw.js` for a new version on navigation or every ~24h, which on an
 * installed phone PWA that stays open for days means a deploy can take that
 * long to reach the user. This triggers `registration.update()`:
 * - whenever the page becomes visible again (foregrounding the app), and
 * - on a 60-minute interval while it stays open.
 * An update is skipped while offline (`navigator.onLine` is false), since a
 * failed fetch would only log noise.
 *
 * Returns a cleanup function that removes the listener and clears the
 * interval.
 */
export function startPwaUpdateChecks(
	registration: ServiceWorkerRegistration | undefined,
	deps: StartPwaUpdateChecksDeps = {}
): () => void {
	const { doc = document, isOnline = () => navigator.onLine } = deps;

	if (!registration) {
		checkNow = undefined;
		return () => {};
	}
	// Re-bound so nested function declarations (hoisted, so TS won't narrow the
	// captured parameter itself) see the non-undefined type.
	const sw = registration;

	async function checkForUpdate(): Promise<boolean> {
		if (!isOnline()) return false;
		await sw.update().catch(() => {
			// A failed check (offline race, SW unregistered mid-flight) is not
			// actionable here; the next trigger tries again.
		});
		// The updatefound event can still be queued when update() resolves.
		return sw.installing !== null;
	}

	checkNow = checkForUpdate;

	function onVisibilityChange(): void {
		if (doc.visibilityState === "visible") void checkForUpdate();
	}

	doc.addEventListener("visibilitychange", onVisibilityChange);
	const intervalId = setInterval(() => {
		void checkForUpdate();
	}, CHECK_INTERVAL_MS);

	return function cleanup(): void {
		doc.removeEventListener("visibilitychange", onVisibilityChange);
		clearInterval(intervalId);
		checkNow = undefined;
	};
}

/** How long the overlay waits without any sign of progress before hiding. */
export const UPDATE_OVERLAY_TIMEOUT_MS = 20_000;

const [update, setUpdate] = createSignal<UpdateState>({ kind: "idle" });
export function isUpdating() {
	return update().kind !== "idle";
}
export function isUpdateLogoComplete() {
	const { kind } = update();
	return kind === "complete" || kind === "pending" || kind === "reloading";
}
export function updateProgress(): UpdateProgress | undefined {
	const state = update();
	return state.kind === "idle" ? undefined : state.progress;
}

export function setUpdatingForTest(isForced: boolean): void {
	setUpdate(
		isForced ? { kind: "updating", progress: undefined } : { kind: "idle" }
	);
}
type ChannelLike = Pick<EventTarget, "addEventListener">;

function defaultChannel(): ChannelLike | null {
	return typeof BroadcastChannel === "undefined"
		? null
		: new BroadcastChannel(UPDATE_CHANNEL);
}

/** The slice of `navigator.serviceWorker` this module needs. */
type ServiceWorkerContainerLike = Pick<EventTarget, "addEventListener"> & {
	controller: unknown;
};

type ReloadOnUpdateDeps = {
	doc?: PwaUpdatesDocument;
	/** `null` means no service-worker support. */
	container?: ServiceWorkerContainerLike | null;
	reload?: () => void;
	/** The new worker's progress channel. `null` means none. */
	channel?: ChannelLike | null;
};

function defaultContainer(): ServiceWorkerContainerLike | null {
	return typeof navigator !== "undefined" && "serviceWorker" in navigator
		? navigator.serviceWorker
		: null;
}

function createUpdateDispatcher(doc: PwaUpdatesDocument, reload: () => void) {
	let stall: ReturnType<typeof setTimeout> | undefined;
	let expiry: ReturnType<typeof setTimeout> | undefined;
	let frame: number | undefined;

	function onVisibilityChange() {
		if (doc.visibilityState === "hidden") {
			if (frame !== undefined) cancelAnimationFrame(frame);
			frame = undefined;
			clearTimeout(expiry);
			send({ type: "tabHidden", now: performance.now() });
		} else {
			frame ??= requestAnimationFrame(() => {
				frame = undefined;
				send({ type: "frame", now: performance.now() });
			});
		}
	}

	function send(event: UpdateEvent) {
		const previous = update();
		const state = transitionUpdate(previous, event);
		if (state === previous) return;
		// Reduced motion can complete synchronously when the target changes.
		batch(() => {
			setUpdate(state);
			scheduleStall(event, state);
			applyHold(previous, state);
		});
	}
	function scheduleStall(event: UpdateEvent, state: UpdateState) {
		// oxlint-disable-next-line jos/no-hand-rolled-machine -- decides whether to start the stall timer, not the next state
		if (event.type === "start" || event.type === "progress") {
			clearTimeout(stall);
			stall = setTimeout(() => {
				send({ type: "timeout" });
			}, UPDATE_OVERLAY_TIMEOUT_MS);
		}
		if (
			state.kind === "activated" ||
			state.kind === "pending" ||
			state.kind === "reloading"
		)
			clearTimeout(stall);
	}
	function stopHold(previous: UpdateState) {
		if (previous.kind === "complete" || previous.kind === "pending")
			doc.removeEventListener("visibilitychange", onVisibilityChange);
		if (frame !== undefined) cancelAnimationFrame(frame);
		frame = undefined;
		clearTimeout(expiry);
	}
	function applyHold(previous: UpdateState, state: UpdateState) {
		if (state.kind === "idle" || state.kind === "reloading") {
			stopHold(previous);
			if (state.kind === "reloading") {
				markUpdateBoot();
				reload();
			}
			return;
		}
		if (state.kind !== "complete" && state.kind !== "pending") return;
		if (previous.kind === "growing" || previous.kind === "activated") {
			doc.addEventListener("visibilitychange", onVisibilityChange);
			onVisibilityChange();
		}
		if (state.kind !== "pending" || state.since === null) return;
		const wait = remainingHold(state, performance.now());
		expiry = setTimeout(() => {
			send({ type: "expiry", now: performance.now() });
		}, Math.ceil(wait));
	}
	return send;
}
/**
 * Reloads the page onto a new build, and flags the update for the overlay.
 * Call at module load, before `registerSW`, so `controller` still reflects
 * the worker that served this page.
 *
 * workbox-window (behind `registerSW`) reloads only on its `activated` event,
 * which it never sends when the browser's navigation update check started
 * installing the new worker before `register()` ran: the common "open the
 * app after a deploy" case. So this listens for `controllerchange` directly
 * and reloads once. A first install (no controller at load) also fires
 * `controllerchange` through `clientsClaim`, and must not reload.
 *
 * The new worker also reports its precache progress on a BroadcastChannel;
 * each message shows the overlay and restarts its timeout.
 *
 */
export function startReloadOnUpdate(deps: ReloadOnUpdateDeps = {}) {
	const {
		container = defaultContainer(),
		doc = document,
		reload = () => {
			window.location.reload();
		},
	} = deps;
	if (!container)
		return {
			watch: () => {},
			onNeedReload: () => {},
			onLogoComplete: () => {},
		};
	const workers = container;
	const wasInitiallyControlled = Boolean(workers.controller);
	let firstController = workers.controller;
	const send = createUpdateDispatcher(doc, reload);
	function onNeedReload() {
		if (!firstController) return;
		// Workbox can report the initial claim after controllerchange.
		if (
			!wasInitiallyControlled &&
			firstController === workers.controller &&
			!isUpdating()
		)
			return;
		send({ type: "activate", now: performance.now() });
	}
	container.addEventListener("controllerchange", () => {
		if (!firstController) {
			firstController = workers.controller;
			return;
		}
		send({ type: "activate", now: performance.now() });
	});
	const channel =
		deps.channel === undefined ? defaultChannel() : deps.channel;
	channel?.addEventListener("message", (event) => {
		const progress = readPrecacheProgress((event as MessageEvent).data);
		if (firstController && progress) send({ type: "progress", progress });
	});
	function start() {
		if (firstController) send({ type: "start" });
	}
	function watch(registration: ServiceWorkerRegistration | undefined) {
		if (!registration) return;

		if (registration.installing) start();
		registration.addEventListener("updatefound", start);
	}
	function onLogoComplete() {
		send({ type: "logoComplete" });
	}
	return { watch, onNeedReload, onLogoComplete };
}
