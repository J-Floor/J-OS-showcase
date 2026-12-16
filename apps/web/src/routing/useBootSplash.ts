import {
	type Accessor,
	createEffect,
	createMemo,
	createSignal,
	onMount,
	onCleanup,
} from "solid-js";

import { defineAbilityFor, sentenceFor } from "../lib/ability.tsx";
import { LOGO_HOLD_MS } from "../lib/logoTiming.ts";
import { isKeeperActive } from "../shared/data/queryKeeper.ts";
import type { ModuleManifest } from "../shared/moduleManifest.ts";
import { prefetchModule, whenModuleReady } from "../shell/prefetchModule.ts";

import {
	type Gate,
	type SplashEntry,
	type SplashEvent,
	type SplashState,
	splashWaitFor,
	transitionBoot,
} from "./bootMachine.ts";

export const SPLASH_PAGE_CAP_MS = 2000;

export function useBootSplash(options: {
	entry: SplashEntry;
	gate: Accessor<Gate>;
	/** undefined while the landing path loads, null outside module routes. */
	page: Accessor<ModuleManifest | null | undefined>;
}) {
	const [state, setState] = createSignal<SplashState>({
		kind: "waiting",
		animation: options.entry,
	});
	const isLifted = createMemo(() => state().kind === "lifted");
	function send(event: SplashEvent) {
		setState((current) => transitionBoot(current, event));
	}

	function finishAnimation() {
		send({ type: "animationDone" });
	}

	if (options.entry === "paint")
		onMount(() => {
			afterPaint(finishAnimation);
		});
	const isHolding = createMemo(() => {
		const current = state();
		return current.kind !== "lifted" && current.animation === "holding";
	});
	createEffect(() => {
		if (!isHolding()) return;
		const timer = setTimeout(finishAnimation, LOGO_HOLD_MS);
		onCleanup(() => {
			clearTimeout(timer);
		});
	});

	// Keep the deadline stable when the last path arrives or changes.
	const waitFor = createMemo(() =>
		isLifted()
			? undefined
			: splashWaitFor(options.gate(), options.page() !== null)
	);
	createEffect(() => {
		if (waitFor() !== "page") return;
		const timer = setTimeout(() => {
			send({ type: "capElapsed" });
		}, SPLASH_PAGE_CAP_MS);
		onCleanup(() => {
			clearTimeout(timer);
		});
	});

	createEffect(() => {
		if (isLifted()) return;
		const gate = options.gate();
		const page = options.page();
		const wait = waitFor();
		send({
			type: "decided",
			waitFor: wait === "page" && page === undefined ? "path" : wait,
		});
		if (gate.kind !== "app" || !page) return;
		const ability = defineAbilityFor(gate.role);
		const can = sentenceFor(() => ability);
		if (!can.I("view").the(page.subject)) {
			send({ type: "pageReady" });
			return;
		}
		if (!isKeeperActive()) return;
		let isCurrent = true;
		onCleanup(() => {
			isCurrent = false;
		});
		prefetchModule(page, can);
		void whenModuleReady(page, can, () => {
			if (isCurrent) send({ type: "chunkSettled" });
		}).then(() => {
			if (isCurrent) send({ type: "pageReady" });
		});
	});
	return {
		state,
		onComplete: () => {
			send({ type: "logoComplete" });
		},
	};
}

// Let the completed mark paint before BrandReveal captures it.
function afterPaint(finish: () => void) {
	let frame = requestAnimationFrame(() => {
		frame = requestAnimationFrame(finish);
	});
	onCleanup(() => {
		cancelAnimationFrame(frame);
	});
}
