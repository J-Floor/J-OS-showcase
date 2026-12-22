// @vitest-environment happy-dom
import { Route, Router, useNavigate } from "@solidjs/router";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import { PeekContext } from "./entity/PeekContext.tsx";
import {
	createLeaveGuards,
	LeaveGuards,
	useLeaveGuard,
} from "./leaveGuards.ts";

afterEach(cleanup);

/** Something typed: it holds every leave it is asked about. */
function Guarded(props: { shouldHold: () => boolean }) {
	// oxlint-disable-next-line solid-reactivity -- one guard for the test's life
	useLeaveGuard(props.shouldHold);
	return null;
}

/** A page at `path` that holds every leave, with a guard on the page and one
 *  in a peek over it, on the real address bar: only it reports Back and Forward. */
async function holdingPage(path: string) {
	window.history.replaceState({ _depth: 0 }, "", path);
	const didAskPage = vi.fn(() => true);
	const didAskPeek = vi.fn(() => true);
	let navigate!: ReturnType<typeof useNavigate>;
	render(() => (
		<Router
			root={(props) => {
				navigate = useNavigate();
				return (
					<LeaveGuards.Provider value={createLeaveGuards()}>
						{props.children}
					</LeaveGuards.Provider>
				);
			}}
		>
			<Route
				path="*"
				component={() => (
					<>
						<p>Page</p>
						<Guarded shouldHold={didAskPage} />
						<PeekContext.Provider
							value={{ viewIn: { label: "", href: "" } }}
						>
							<Guarded shouldHold={didAskPeek} />
						</PeekContext.Provider>
					</>
				)}
			/>
		</Router>
	));
	await screen.findByText("Page");
	return {
		didAskPage,
		didAskPeek,
		go: (to: string) => {
			navigate(to);
		},
		/** What the browser does on Back or Forward: the address moves, then
		 *  the page hears of it. */
		travel: (steps: number, to: string) => {
			const { _depth: depth } = window.history.state as {
				_depth: number;
			};
			window.history.replaceState({ _depth: depth + steps }, "", to);
			window.dispatchEvent(new PopStateEvent("popstate"));
		},
	};
}

const SHEET = "/community?tab=chat&suggestion=s1";

test.each([
	["opening a record over the page", SHEET, `${SHEET}&open=person:p1`],
	[
		"stepping to another one",
		`${SHEET}&open=person:p1`,
		`${SHEET}&open=person:p2`,
	],
	["taking it away", `${SHEET}&open=person:p1`, SHEET],
])("%s asks the peek's guard, not the page's", async (_what, from, to) => {
	const { didAskPage, didAskPeek, go } = await holdingPage(from);
	go(to);
	expect(didAskPeek).toHaveBeenCalled();
	expect(didAskPage).not.toHaveBeenCalled();
});

test.each([
	["Back from a peek to its page", -1, `${SHEET}&open=person:p1`, SHEET],
	["Forward onto a peek", 1, SHEET, `${SHEET}&open=person:p1`],
])(
	"%s asks the peek's guard, not the page's",
	async (_what, steps, from, to) => {
		const { didAskPage, didAskPeek, travel } = await holdingPage(from);
		travel(steps, to);
		expect(didAskPeek).toHaveBeenCalled();
		expect(didAskPage).not.toHaveBeenCalled();
	}
);

test("Back to another page asks the page's guard", async () => {
	const { didAskPage, travel } = await holdingPage(SHEET);
	travel(-1, "/events");
	expect(didAskPage).toHaveBeenCalled();
});

test.each([
	["another sheet", "/community?tab=chat&suggestion=s2"],
	[
		"another sheet with a record over it",
		"/community?tab=chat&suggestion=s2&open=person:p1",
	],
	["another tab", "/community?tab=members"],
	["another page", "/events"],
])("%s asks the page's guard", async (_what, to) => {
	const { didAskPage, go } = await holdingPage(SHEET);
	go(to);
	expect(didAskPage).toHaveBeenCalled();
});
