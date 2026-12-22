import { type BeforeLeaveEventArgs, useBeforeLeave } from "@solidjs/router";
import { createContext, onCleanup, useContext } from "solid-js";

import { usePeek } from "./entity/PeekContext.tsx";
import { PEEK_PARAM } from "./entity/peekParam.ts";

/**
 * Asked before the app leaves where it is (a page, a tab, a sheet's URL,
 * Back): true holds the leave, and `proceed` goes ahead with it later, once
 * the person has agreed.
 */
type LeaveGuard = (proceed: () => void) => boolean;

type LeaveGuardRegistry = {
	/** Asks `shouldHold` until the caller's owner is disposed. A guard on the
	 *  page itself is not asked when only the peek over it changes. */
	add: (shouldHold: LeaveGuard, place: "page" | "peek") => void;
};

/** The address without the peek over it, for comparing two of them. */
function pageUnder(address: string): string {
	const url = new URL(address, "https://page.invalid");
	url.searchParams.delete(PEEK_PARAM);
	url.searchParams.sort();
	return `${url.pathname}${url.search}`;
}

/** Whether the page stays and only the peek over it opens, closes or steps to
 *  another record: what is typed on the page is safe, what is typed in the
 *  peek is not. Back and Forward come as a number of steps, with the address
 *  already moved on. */
function isPageStaying({ from, to }: BeforeLeaveEventArgs): boolean {
	const target =
		typeof to === "number"
			? `${window.location.pathname}${window.location.search}`
			: to;
	return pageUnder(target) === pageUnder(`${from.pathname}${from.search}`);
}

/**
 * The shell's one router leave listener, asking every registered guard.
 * Called before `usePageTransitions`, so it hears a leave first: a held
 * leave never starts a page transition, and `proceed` replays the leave
 * through that hook, which animates it then.
 */
export function createLeaveGuards(): LeaveGuardRegistry {
	const guards = new Map<LeaveGuard, "page" | "peek">();
	useBeforeLeave((event) => {
		if (event.defaultPrevented) return;
		const isPageSafe = isPageStaying(event);
		for (const [shouldHold, place] of guards) {
			if (place === "page" && isPageSafe) continue;
			if (
				shouldHold(() => {
					event.retry();
				})
			) {
				event.preventDefault();
				return;
			}
		}
	});
	return {
		add(shouldHold, place) {
			guards.set(shouldHold, place);
			onCleanup(() => guards.delete(shouldHold));
		},
	};
}

/** The shell's guards; none outside the shell (a component rendered on its
 *  own, as in a unit test), where nothing can leave. */
export const LeaveGuards = createContext<LeaveGuardRegistry>();

/** Asks `shouldHold` before every leave while the caller lives. */
export function useLeaveGuard(shouldHold: LeaveGuard): void {
	const place = usePeek() === undefined ? "page" : "peek";
	useContext(LeaveGuards)?.add(shouldHold, place);
}
