import {
	type Accessor,
	createEffect,
	createMemo,
	createSignal,
	onMount,
	onCleanup,
} from "solid-js";

import { defineAbilityFor, sentenceFor } from "../lib/ability.tsx";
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

export const SPLASH_MIN_MS = 900;
export const SPLASH_PAGE_CAP_MS = 2000;

export function useBootSplash(options: {
	entry: SplashEntry;
	gate: Accessor<Gate>;
	/** undefined while the landing path loads, null outside module routes. */
	page: Accessor<ModuleManifest | null | undefined>;
}): Accessor<SplashState> {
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

	onMount(() => {
		if (options.entry === "paint") {
			// Let the completed mark paint before BrandReveal captures it.
			let frame = requestAnimationFrame(() => {
				frame = requestAnimationFrame(finishAnimation);
			});
			onCleanup(() => {
				cancelAnimationFrame(frame);
			});
			return;
		}
		const timer = setTimeout(finishAnimation, SPLASH_MIN_MS);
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
		const wait = waitFor();
		if (!wait) return;
		send({ type: "decided", waitFor: wait });
		if (wait !== "page") return;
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
		if (gate.kind !== "app" || page === null) return;
		send({ type: "pageChanged" });
		if (!page) return;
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
		void whenModuleReady(page, can).then(() => {
			if (isCurrent) send({ type: "pageReady" });
		});
	});
	return state;
}
