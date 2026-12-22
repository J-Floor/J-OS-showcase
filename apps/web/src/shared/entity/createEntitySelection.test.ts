// @vitest-environment happy-dom
/* oxlint-disable solid-reactivity -- this is a headless-hook harness, not a
   component: signal accessors (`rows`) are passed straight through to
   `createEntitySelection`'s `rows` option, which reads them inside its own
   effects. There is no JSX or event handler here for the plugin to recognise
   as a tracked scope. */
import { viewTransition } from "@j-os/design-system";
import {
	MemoryRouter,
	Router,
	createMemoryHistory,
	useLocation,
	useBeforeLeave,
	useNavigate,
	useSearchParams,
} from "@solidjs/router";
import { cleanup, render, waitFor } from "@solidjs/testing-library";
import {
	createComponent,
	createEffect,
	createRoot,
	createSignal,
	untrack,
} from "solid-js";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import { createEntitySelection } from "./createEntitySelection.ts";
import { pushedOpenState } from "./pushedOpen.ts";

afterEach(cleanup);

type Row = {
	_id: string;
	tag?: string;
};

const rowA: Row = { _id: "a1" };
const rowB: Row = { _id: "b1" };

// createEntitySelection calls useSearchParams, which needs Router context. This
// file is `.ts`, not `.tsx` (matches createEntitySelection.ts, the hook it
// specs), so the harness below never uses JSX — it composes Router/Route via
// their plain-object config API (createComponent + a RouteDefinition), and
// captures the hook's return value into `bag.sel` instead of rendering markup
// and driving it through simulated clicks.
//
// `bag.search` mirrors `useLocation().search` — solid-router's own
// `MemoryHistory.get()` does not reliably reflect a `setSearchParams` write in
// this harness (its navigation goes through `startTransition`), so URL
// assertions read the router's canonical reactive location instead.
type Bag = {
	sel?: ReturnType<typeof createEntitySelection<Row>>;
	search?: () => string;
	pathname?: () => string;
};

function renderHarness(
	rows: () => Row[] | undefined,
	options?: {
		history?: ReturnType<typeof createMemoryHistory>;
		param?: string;
		slugOf?: (row: Row) => string;
	}
): Bag {
	const bag: Bag = {};
	const parameter = options?.param ?? "x";
	function Harness() {
		bag.sel = createEntitySelection<Row>({
			rows,
			param: parameter,
			slugOf: options?.slugOf,
		});
		const location = useLocation();
		bag.search = () => location.search;
		bag.pathname = () => location.pathname;
		return null;
	}
	render(() =>
		createComponent(MemoryRouter, {
			history: options?.history ?? createMemoryHistory(),
			children: { path: "*", component: Harness },
		})
	);
	return bag;
}

test("inbound ?x=id opens optimistically before rows load, resolves once they arrive", async () => {
	const [rows, setRows] = createSignal<Row[] | undefined>();
	const history = createMemoryHistory();
	history.set({ value: "/anything?x=a1", replace: true });
	const bag = renderHarness(rows, { history });

	// Rows haven't loaded yet — opens immediately anyway; the sheet shows a
	// skeleton (selected() undefined) instead of flashing the create form.
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});
	expect(bag.sel?.requestedId()).toBe("a1");
	expect(bag.sel?.selected()).toBeUndefined();

	setRows([rowA]);
	await waitFor(() => {
		expect(bag.sel?.selected()).toEqual(rowA);
	});
});

test("close clears open and requestedId and removes the param (replace:true)", async () => {
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const bag = renderHarness(rows);

	bag.sel?.openRow(rowA);
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=a1");
	});

	bag.sel?.close();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(bag.sel?.requestedId()).toBeUndefined();
	await waitFor(() => {
		expect(bag.search?.()).not.toContain("x=");
	});
});

test("re-selecting the same id after close re-opens it (bug #60 regression)", async () => {
	const [rows] = createSignal<Row[] | undefined>([rowA]);
	// A base entry to be on: close() pops the entry the open pushed (as in the
	// real app, where the sheet always opens from some page).
	const history = createMemoryHistory();
	history.set({ value: "/events", replace: true });
	const bag = renderHarness(rows, { history });

	bag.sel?.openRow(rowA);
	// Wait for the open's URL push to settle before closing — close() pops that
	// entry, so it must exist first (a real open→close always spans a tick).
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=a1");
	});
	expect(bag.sel?.open()).toBe(true);

	bag.sel?.close();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});

	// The regression: close() must clear requestedId, not just the URL param —
	// otherwise the inbound-param effect sees requestedId() === wanted and skips
	// reopening.
	bag.sel?.openRow(rowA);
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});
	expect(bag.sel?.requestedId()).toBe("a1");
});

test("closes when the open row vanishes from the live list", async () => {
	const [rows, setRows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const history = createMemoryHistory();
	history.set({ value: "/events", replace: true });
	const bag = renderHarness(rows, { history });

	bag.sel?.openRow(rowA);
	// Let the open settle (URL pushed) before the row vanishes — the sheet was
	// genuinely open and on screen, then the row is deleted.
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=a1");
	});
	expect(bag.sel?.open()).toBe(true);

	setRows([rowB]);
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(bag.sel?.requestedId()).toBeUndefined();
});

test("a row absent for one update and back in the same tick keeps the sheet open", async () => {
	const [rows, setRows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const history = createMemoryHistory();
	history.set({ value: "/events", replace: true });
	const bag = renderHarness(rows, { history });

	bag.sel?.openRow(rowA);
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=a1");
	});

	// Two queries updated by one server message reach the app one after the
	// other: the row is in neither list for a moment, then in the other.
	setRows([rowB]);
	setRows([rowA, rowB]);
	await new Promise((resolve) => {
		setTimeout(resolve, 20);
	});
	expect(bag.sel?.open()).toBe(true);
	expect(bag.search?.()).toContain("x=a1");
});

test("openCreate opens the create form with the reserved ?x=new sentinel", async () => {
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const bag = renderHarness(rows);

	bag.sel?.openRow(rowA);
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});

	bag.sel?.openCreate();
	await waitFor(() => {
		expect(bag.sel?.requestedId()).toBeUndefined();
	});
	expect(bag.sel?.open()).toBe(true);
	// `selected()` stays undefined (the sentinel matches no row), so the sheet
	// renders the create form. The param is the `new` sentinel — create is now
	// URL-linked so the Back button can close it (not a row id, though).
	expect(bag.sel?.selected()).toBeUndefined();
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=new");
	});
});

test("reopening the same row via an inbound nav after close works (command-palette reopen)", async () => {
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const history = createMemoryHistory();
	history.set({ value: "/events", replace: true });
	const bag = renderHarness(rows, { history });

	// Command palette opens a row by navigating to its URL (a push).
	history.set({ value: "/events?x=a1" });
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});
	expect(bag.sel?.requestedId()).toBe("a1");

	bag.sel?.close();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	// close() must clear requestedId (not just the URL), or the inbound effect
	// sees requestedId === wanted and refuses to reopen the same row.
	expect(bag.sel?.requestedId()).toBeUndefined();
	// Let the close's URL write settle (a real reopen is seconds later).
	await waitFor(() => {
		expect(bag.search?.()).not.toContain("x=a1");
	});

	// Palette navigates to the same URL again — the sheet must reopen.
	history.set({ value: "/events?x=a1" });
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});
	expect(bag.sel?.requestedId()).toBe("a1");
});

test("system Back closes the sheet and stays on the page", async () => {
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const history = createMemoryHistory();
	history.set({ value: "/events", replace: true });
	const bag = renderHarness(rows, { history });

	bag.sel?.openRow(rowA);
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=a1");
	});
	expect(bag.sel?.open()).toBe(true);

	// The system/browser Back button: pop the entry the open pushed.
	history.back();

	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(bag.sel?.requestedId()).toBeUndefined();
	expect(bag.search?.()).not.toContain("x=");
	// Still on the same page — Back closed the sheet, it did not navigate away.
	expect(bag.pathname?.()).toBe("/events");
});

test("stepping row→row does not stack history: one Back closes to the page", async () => {
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const history = createMemoryHistory();
	history.set({ value: "/events", replace: true });
	const bag = renderHarness(rows, { history });

	bag.sel?.openRow(rowA);
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=a1");
	});
	// Step to another row while the sheet is open — must REPLACE, not push.
	bag.sel?.openRow(rowB);
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=b1");
	});

	// One Back returns to the page with the sheet closed — NOT to rowA (which
	// would prove stepping stacked an extra entry).
	history.back();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(bag.search?.()).not.toContain("x=");
	expect(bag.pathname?.()).toBe("/events");
});

test("close(false) clears in place without popping history (programmatic close during another nav)", async () => {
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const history = createMemoryHistory();
	history.set({ value: "/inventory?tab=items", replace: true });
	const bag = renderHarness(rows, { history });

	bag.sel?.openRow(rowA);
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=a1");
	});

	// A tab switch closes the sheet and then writes its own new URL — a
	// history traversal here would race that write. close(false) must only
	// clear state + param in place, leaving the current entry (and its `tab`)
	// intact rather than navigating back.
	bag.sel?.close(false);
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(bag.search?.()).not.toContain("x=a1");
	expect(bag.search?.()).toContain("tab=items");
	expect(bag.pathname?.()).toBe("/inventory");
});

test("close() consumes the pushed entry (pops history), staying on the page", async () => {
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const history = createMemoryHistory();
	history.set({ value: "/events", replace: true });
	const bag = renderHarness(rows, { history });

	bag.sel?.openRow(rowA);
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=a1");
	});

	bag.sel?.close();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(bag.search?.()).not.toContain("x=");
	expect(bag.pathname?.()).toBe("/events");
});

test("a deep-linked sheet closes in place without leaving the app", async () => {
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const history = createMemoryHistory();
	// Cold landing directly on the deep link — the hook pushed no entry.
	history.set({ value: "/events?x=a1", replace: true });
	const bag = renderHarness(rows, { history });

	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});

	bag.sel?.close();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(bag.sel?.requestedId()).toBeUndefined();
	expect(bag.search?.()).not.toContain("x=");
	// Closed in place: still on the events page, not navigated out of the app.
	expect(bag.pathname?.()).toBe("/events");
});

test("Back closes a sheet reached by navigating in from another page, staying on the list", async () => {
	// Cold-inbound synthesis rewrites the real `window.history`, so this one
	// runs under the window-bound Router (jsdom implements History).
	window.history.replaceState(null, "", "/home");
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const bag: Bag & { navigate?: ReturnType<typeof useNavigate> } = {};
	function Harness() {
		bag.sel = createEntitySelection<Row>({ rows, param: "x" });
		bag.navigate = useNavigate();
		const location = useLocation();
		bag.search = () => location.search;
		bag.pathname = () => location.pathname;
		return null;
	}
	render(() =>
		createComponent(Router, {
			children: { path: "*", component: Harness },
		})
	);

	// What a command-palette pick does: a plain router navigation.
	bag.navigate?.("/events?x=a1");
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});
	await waitFor(() => {
		expect(window.location.search).toBe("?x=a1");
	});

	window.history.back();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(bag.pathname?.()).toBe("/events");
	expect(window.location.pathname).toBe("/events");

	// Picking the same row again reopens it, and Back closes it again.
	bag.navigate?.("/events?x=a1");
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});
	await waitFor(() => {
		expect(window.location.search).toBe("?x=a1");
	});
	window.history.back();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(window.location.pathname).toBe("/events");
});

test("navigating in from the same list adds no duplicate list entry: one Back closes, the next leaves", async () => {
	window.history.replaceState(null, "", "/home");
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const bag: Bag & { navigate?: ReturnType<typeof useNavigate> } = {};
	function Harness() {
		bag.sel = createEntitySelection<Row>({ rows, param: "x" });
		bag.navigate = useNavigate();
		const location = useLocation();
		bag.pathname = () => location.pathname;
		return null;
	}
	render(() =>
		createComponent(Router, {
			children: { path: "*", component: Harness },
		})
	);

	bag.navigate?.("/events");
	await waitFor(() => {
		expect(window.location.pathname).toBe("/events");
	});
	// A command-palette pick while already on the list.
	bag.navigate?.("/events?x=a1");
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});
	await waitFor(() => {
		expect(window.location.search).toBe("?x=a1");
	});

	window.history.back();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(window.location.pathname).toBe("/events");

	window.history.back();
	await waitFor(() => {
		expect(window.location.pathname).toBe("/home");
	});
});

test("a same-list pick stays one Back deep even when the page rewrites another param as it opens", async () => {
	window.history.replaceState(null, "", "/home");
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const bag: Bag & { navigate?: ReturnType<typeof useNavigate> } = {};
	function Harness() {
		bag.sel = createEntitySelection<Row>({ rows, param: "x" });
		bag.navigate = useNavigate();
		const [params, setParams] = useSearchParams();
		// What Community's tab-follow does: once the sheet opens, put the
		// row's tab in the URL with `replace`.
		createEffect(() => {
			if (bag.sel?.requestedId() !== undefined && params.tab !== "t2")
				setParams({ tab: "t2" }, { replace: true });
		});
		return null;
	}
	render(() =>
		createComponent(Router, {
			children: { path: "*", component: Harness },
		})
	);

	bag.navigate?.("/events");
	await waitFor(() => {
		expect(window.location.pathname).toBe("/events");
	});
	bag.navigate?.("/events?x=a1");
	await waitFor(() => {
		expect(window.location.search).toContain("tab=t2");
	});
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});

	window.history.back();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(window.location.pathname).toBe("/events");

	window.history.back();
	await waitFor(() => {
		expect(window.location.pathname).toBe("/home");
	});
});

test("Back closes the create sheet opened via openCreate", async () => {
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const history = createMemoryHistory();
	history.set({ value: "/events", replace: true });
	const bag = renderHarness(rows, { history });

	bag.sel?.openCreate();
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=new");
	});
	expect(bag.sel?.open()).toBe(true);

	history.back();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(bag.search?.()).not.toContain("x=");
	expect(bag.pathname?.()).toBe("/events");
});

test("a custom slugOf, not _id, drives the inbound match, selected(), and close-on-vanish", async () => {
	const tagged: Row = { _id: "id1", tag: "TAG-1" };
	const [rows, setRows] = createSignal<Row[] | undefined>([tagged]);
	const history = createMemoryHistory();
	history.set({ value: "/anything?x=TAG-1", replace: true });
	const bag = renderHarness(rows, {
		history,
		slugOf: (row) => row.tag ?? row._id,
	});

	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});
	expect(bag.sel?.requestedId()).toBe("TAG-1");
	expect(bag.sel?.selected()?._id).toBe("id1");

	setRows([]);
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(bag.sel?.requestedId()).toBeUndefined();
});

test("openRow opens immediately before rows load; selected() fills in when they arrive", async () => {
	const [rows, setRows] = createSignal<Row[] | undefined>();
	const history = createMemoryHistory();
	history.set({ value: "/events", replace: true });
	const bag = renderHarness(rows, { history });

	bag.sel?.openRow(rowA);
	// Open now, even though rows are still loading.
	expect(bag.sel?.open()).toBe(true);
	expect(bag.sel?.requestedId()).toBe("a1");
	expect(bag.sel?.selected()).toBeUndefined();

	setRows([rowA, rowB]);
	await waitFor(() => {
		expect(bag.sel?.selected()).toEqual(rowA);
	});
});

test("a cold inbound ?x=a1 opens loading before rows, resolves when they load", async () => {
	const [rows, setRows] = createSignal<Row[] | undefined>();
	const history = createMemoryHistory();
	history.set({ value: "/events?x=a1", replace: true });
	const bag = renderHarness(rows, { history });

	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});
	expect(bag.sel?.requestedId()).toBe("a1");
	expect(bag.sel?.selected()).toBeUndefined();

	setRows([rowA, rowB]);
	await waitFor(() => {
		expect(bag.sel?.selected()).toEqual(rowA);
	});
});

test("optimistically-opened sheet closes if the loaded list turns out to lack the id (dead link)", async () => {
	const [rows, setRows] = createSignal<Row[] | undefined>();
	const history = createMemoryHistory();
	history.set({ value: "/events?x=a1", replace: true });
	const bag = renderHarness(rows, { history });

	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});
	expect(bag.sel?.selected()).toBeUndefined();

	// Rows load, but the requested id was never there (bad link, or deleted
	// before it loaded) — the optimistic open must retract.
	setRows([rowB]);
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(bag.sel?.requestedId()).toBeUndefined();
	await waitFor(() => {
		expect(bag.search?.()).not.toContain("x=a1");
	});
});

test("a dead deep-link with rows already loaded at mount clears the stale param and opens no sheet", async () => {
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const history = createMemoryHistory();
	// Rows are loaded (not undefined) from the very first render — the
	// LOADED-but-absent branch, not the still-loading optimistic-open one.
	history.set({ value: "/events?x=missing", replace: true });
	const bag = renderHarness(rows, { history });

	await waitFor(() => {
		expect(bag.search?.()).not.toContain("x=missing");
	});
	expect(bag.sel?.open()).toBe(false);
	expect(bag.sel?.requestedId()).toBeUndefined();
});

test("a valid deep-link with rows already loaded at mount still opens", async () => {
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const history = createMemoryHistory();
	history.set({ value: "/events?x=a1", replace: true });
	const bag = renderHarness(rows, { history });

	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});
	expect(bag.sel?.requestedId()).toBe("a1");
	expect(bag.sel?.selected()).toEqual(rowA);
	expect(bag.search?.()).toContain("x=a1");
});

test("loading() is true only while a real row is selected but not yet resolved; creating() only in the open create form", async () => {
	const [rows, setRows] = createSignal<Row[] | undefined>();
	const history = createMemoryHistory();
	history.set({ value: "/events", replace: true });
	const bag = renderHarness(rows, { history });

	// Nothing open yet: neither loading nor creating.
	expect(bag.sel?.loading()).toBe(false);
	expect(bag.sel?.creating()).toBe(false);

	// A real row opened optimistically before rows arrive: loading, not
	// creating.
	bag.sel?.openRow(rowA);
	expect(bag.sel?.loading()).toBe(true);
	expect(bag.sel?.creating()).toBe(false);

	// Rows arrive and resolve the row: loading clears.
	setRows([rowA, rowB]);
	await waitFor(() => {
		expect(bag.sel?.selected()).toEqual(rowA);
	});
	expect(bag.sel?.loading()).toBe(false);
	expect(bag.sel?.creating()).toBe(false);

	bag.sel?.close();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});

	// The create form: creating, never loading (there is no slug to resolve).
	bag.sel?.openCreate();
	expect(bag.sel?.creating()).toBe(true);
	expect(bag.sel?.loading()).toBe(false);
});

/** Installs a View Transitions fake whose transitions finish only when the
 *  returned `finish` is called. */
function holdTransitions(): { finish: () => void; restore: () => void } {
	const resolvers: (() => void)[] = [];
	const finished = new Promise<void>((resolve) => {
		resolvers.push(resolve);
	});
	Object.assign(document, {
		startViewTransition: (update: () => Promise<void> | void) => {
			const updated = Promise.resolve().then(update);
			return { finished, updateCallbackDone: updated, ready: updated };
		},
	});
	vi.stubGlobal("matchMedia", () => ({ matches: false }));
	return {
		finish: () => {
			for (const resolve of resolvers) resolve();
		},
		restore: () => {
			Reflect.deleteProperty(document, "startViewTransition");
			vi.unstubAllGlobals();
		},
	};
}

test("a closed sheet keeps showing its row until its close transition finishes", async () => {
	const transitions = holdTransitions();
	onTestFinished(transitions.restore);
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const bag = renderHarness(rows);
	bag.sel?.openRow(rowA);
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=a1");
	});

	// The sheet's close morph: started right as the selection closes.
	bag.sel?.close(false);
	void viewTransition(() => {});
	expect(bag.sel?.open()).toBe(false);
	expect(bag.sel?.requestedId()).toBeUndefined();
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(bag.sel?.selected()).toEqual(rowA);
	// For a sheet that looks its row up itself (the roster does).
	expect(bag.sel?.shownId()).toBe("a1");
	expect(bag.sel?.creating()).toBe(false);
	expect(bag.sel?.loading()).toBe(false);

	transitions.finish();
	await waitFor(() => {
		expect(bag.sel?.selected()).toBeUndefined();
	});
	expect(bag.sel?.shownId()).toBeUndefined();
});

test("without a close transition the row is let go at once; a reopen shows the new row", async () => {
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const bag = renderHarness(rows);
	bag.sel?.openRow(rowA);
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=a1");
	});
	bag.sel?.close(false);
	await waitFor(() => {
		expect(bag.sel?.selected()).toBeUndefined();
	});
	bag.sel?.openCreate();
	expect(bag.sel?.selected()).toBeUndefined();
	expect(bag.sel?.creating()).toBe(true);
});

test("opening the create form while a close still holds the old row shows the create form", async () => {
	const transitions = holdTransitions();
	onTestFinished(transitions.restore);
	const [rows] = createSignal<Row[] | undefined>([rowA]);
	const bag = renderHarness(rows);
	bag.sel?.openRow(rowA);
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=a1");
	});
	bag.sel?.close(false);
	void viewTransition(() => {});
	bag.sel?.openCreate();
	expect(bag.sel?.selected()).toBeUndefined();
	expect(bag.sel?.creating()).toBe(true);
	transitions.finish();
});

test("an intent to open prebuilds the sheet, and it stays built", () => {
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const bag = renderHarness(rows);
	expect(bag.sel?.prebuild()).toBe(false);
	bag.sel?.intend();
	expect(bag.sel?.prebuild()).toBe(true);
	bag.sel?.openRow(rowA);
	bag.sel?.close(false);
	expect(bag.sel?.prebuild()).toBe(true);
});

/** A window-bound router on `/home` whose selection mounts only when told to,
 *  after the test has pushed an entry (as a search pick does). */
function renderLateMount() {
	window.history.replaceState(null, "", "/home");
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const bag: Bag & { navigate?: ReturnType<typeof useNavigate> } = {};
	const [mounted, setMounted] = createSignal(false);
	function Harness() {
		bag.navigate = useNavigate();
		createEffect(() => {
			if (mounted())
				untrack(() => {
					bag.sel = createEntitySelection<Row>({ rows, param: "x" });
				});
		});
		return null;
	}
	render(() =>
		createComponent(Router, {
			children: { path: "*", component: Harness },
		})
	);
	return {
		bag,
		mount: () => {
			setMounted(true);
		},
	};
}

test("a selection mounted after an in-app push claims that entry: close and Back pop one entry, no duplicate", async () => {
	const { bag, mount } = renderLateMount();

	bag.navigate?.("/events");
	await waitFor(() => {
		expect(window.location.pathname).toBe("/events");
	});
	// What a search pick does: the param goes on while the selection is not
	// mounted yet, and the selection mounts after the push.
	bag.navigate?.("/events?x=a1", { state: pushedOpenState("x") });
	await waitFor(() => {
		expect(window.location.search).toBe("?x=a1");
	});
	const lengthAfterPush = window.history.length;
	mount();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});
	// Claiming the entry writes nothing: no replace-and-push pair.
	expect(window.history).toHaveLength(lengthAfterPush);
	// The router's own depth bookkeeping rides along with the marker.
	expect(window.history.state).toMatchObject({ openedByPush: "x" });
	expect(window.history.state).toHaveProperty("_depth");

	bag.sel?.close();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(false);
	});
	expect(window.location.pathname).toBe("/events");
	expect(window.location.search).toBe("");

	// One entry was pushed, so one Back leaves the list.
	window.history.back();
	await waitFor(() => {
		expect(window.location.pathname).toBe("/home");
	});
});

test("stepping row to row on a pushed entry keeps its pushed-open marker", async () => {
	const { bag, mount } = renderLateMount();
	bag.navigate?.("/events?x=a1", { state: pushedOpenState("x") });
	await waitFor(() => {
		expect(window.location.search).toBe("?x=a1");
	});
	mount();
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});

	bag.sel?.openRow(rowB);
	await waitFor(() => {
		expect(window.location.search).toBe("?x=b1");
	});
	expect(window.history.state).toMatchObject({ openedByPush: "x" });
});

test("a dead link on a pushed entry goes back instead of leaving a duplicate of the page", async () => {
	const { bag, mount } = renderLateMount();
	bag.navigate?.("/events");
	await waitFor(() => {
		expect(window.location.pathname).toBe("/events");
	});
	bag.navigate?.("/events?x=missing", { state: pushedOpenState("x") });
	await waitFor(() => {
		expect(window.location.search).toBe("?x=missing");
	});
	mount();
	await waitFor(() => {
		expect(window.location.search).toBe("");
	});
	expect(window.location.pathname).toBe("/events");

	// The pushed entry is gone, not replaced: one Back leaves the page.
	window.history.back();
	await waitFor(() => {
		expect(window.location.pathname).toBe("/home");
	});
});

test("a vanish judged after the selection is disposed writes nothing to the URL", async () => {
	const [rows, setRows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const history = createMemoryHistory();
	history.set({ value: "/events", replace: true });
	const bag: Bag & { dispose?: () => void } = {};
	function Harness() {
		const location = useLocation();
		bag.search = () => location.search;
		createRoot((dispose) => {
			bag.dispose = dispose;
			bag.sel = createEntitySelection<Row>({ rows, param: "x" });
		});
		return null;
	}
	render(() =>
		createComponent(MemoryRouter, {
			history,
			children: { path: "*", component: Harness },
		})
	);
	bag.sel?.openRow(rowA);
	await waitFor(() => {
		expect(bag.search?.()).toContain("x=a1");
	});

	// The page is left (selection disposed) in the tick the row vanishes: the
	// judging microtask is already queued, and the URL is the next page's.
	setRows([rowB]);
	bag.dispose?.();
	await new Promise((resolve) => {
		setTimeout(resolve, 20);
	});
	expect(bag.search?.()).toContain("x=a1");
});

test("Back from a cold link asks the leave listeners: what was typed in the sheet can be held", async () => {
	window.history.replaceState({ _depth: 0 }, "", "/start");
	const [rows] = createSignal<Row[] | undefined>([rowA]);
	const bag: Bag & { navigate?: ReturnType<typeof useNavigate> } = {};
	const didAsk = vi.fn((event: { preventDefault: () => void }) => {
		event.preventDefault();
	});
	let isTyped = false;
	function Harness() {
		bag.navigate = useNavigate();
		useBeforeLeave((event) => {
			if (isTyped) didAsk(event);
		});
		bag.sel = createEntitySelection<Row>({ rows, param: "x" });
		return null;
	}
	render(() =>
		createComponent(Router, {
			children: { path: "*", component: Harness },
		})
	);
	// The one entry of the tab, as a link opened from an email.
	bag.navigate?.("/events?x=a1", { replace: true });
	await waitFor(() => {
		expect(bag.sel?.open()).toBe(true);
	});
	isTyped = true;
	window.history.back();
	await waitFor(() => {
		expect(didAsk).toHaveBeenCalledOnce();
	});
	await waitFor(() => {
		expect(window.location.search).toBe("?x=a1");
	});
	expect(bag.sel?.open()).toBe(true);
});

test("after a reload with a peek over a sheet, closing the peek leaves the sheet, and Back then closes it", async () => {
	const [rows] = createSignal<Row[] | undefined>([rowA, rowB]);
	const sheet: Bag & { navigate?: ReturnType<typeof useNavigate> } = {};
	const peek: Bag = {};
	const [mounted, setMounted] = createSignal(false);
	function Harness() {
		sheet.navigate = useNavigate();
		createEffect(() => {
			if (!mounted()) return;
			untrack(() => {
				sheet.sel = createEntitySelection<Row>({ rows, param: "x" });
				peek.sel = createEntitySelection<Row>({ rows, param: "open" });
			});
		});
		return null;
	}
	window.history.replaceState({ _depth: 0 }, "", "/events");
	render(() =>
		createComponent(Router, {
			children: { path: "*", component: Harness },
		})
	);
	// The entries a reload finds: the list, the sheet, the peek over it.
	sheet.navigate?.("/events?x=a1");
	await waitFor(() => {
		expect(window.location.search).toBe("?x=a1");
	});
	sheet.navigate?.("/events?x=a1&open=b1", {
		state: pushedOpenState("open"),
	});
	await waitFor(() => {
		expect(window.location.search).toBe("?x=a1&open=b1");
	});
	setMounted(true);
	await waitFor(() => {
		expect(peek.sel?.open()).toBe(true);
	});

	peek.sel?.close();
	await waitFor(() => {
		expect(peek.sel?.open()).toBe(false);
	});
	expect(window.location.search).toBe("?x=a1");
	expect(sheet.sel?.open()).toBe(true);

	sheet.sel?.close();
	await waitFor(() => {
		expect(sheet.sel?.open()).toBe(false);
	});
	expect(window.location.pathname).toBe("/events");
	expect(window.location.search).toBe("");
});
