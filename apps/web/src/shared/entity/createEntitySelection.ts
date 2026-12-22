import { createMorphHold } from "@j-os/design-system";
import {
	useIsRouting,
	useLocation,
	useNavigate,
	useSearchParams,
} from "@solidjs/router";
import {
	type Accessor,
	batch,
	createEffect,
	createSignal,
	on,
	onCleanup,
	type Setter,
} from "solid-js";

import type { SetParams } from "../types.ts";
import type { EntityRow } from "../types.ts";

import {
	createParameterClearer,
	isPushedOpen,
	isUnderPushedOpen,
	pushedOpenState,
} from "./pushedOpen.ts";

/** Reserved param value for the create form. A row's slug is its `_id` (or a
 *  per-module override like `assetTag`), so `new` cannot collide with one. It
 *  lets the create sheet be URL-backed too, so the Back button closes it. */
const CREATE_SLUG = "new";

/** The value of `param` in the real browser URL, or `undefined` when there is
 *  no `window`, no real location, or the router is not window-bound (tests
 *  under MemoryRouter, whose URL lives in an in-memory history, not
 *  `window.location`). Gates the cold-inbound history synthesis to the browser. */
function parameterInWindowUrl(parameter: string): string | undefined {
	return typeof window === "undefined"
		? undefined
		: (new URLSearchParams(window.location.search).get(parameter) ??
				undefined);
}

type Navigate = ReturnType<typeof useNavigate>;

type SearchParameters = ReturnType<typeof useSearchParams>[0];

type EntitySelectionOptions<Row extends EntityRow> = {
	rows: () => Row[] | undefined;
	param: string;
	/** Inbound links only open / outbound writes only happen when true. Tabbed
	 *  pages pass `activeTab() === myTab`; single-table pages omit (defaults
	 *  true). */
	active?: () => boolean;
	/** Tabbed pages: called with an inbound slug that belongs to another tab so
	 *  the page can switch the active tab first (side effect; returns void).
	 *  The hook re-checks `active()` next tick and opens once this tab is on
	 *  screen. */
	onNeedTab?: (slug: string) => void;
	/** How a row is identified in the URL — `slugOf(desc, row)`. Default
	 *  `_id`. */
	slugOf?: ((row: Row) => string) | undefined;
};

type EntitySelectionApi<Row> = {
	selected: () => Row | undefined;
	/** The slug asked for: set by an open, cleared at once by a close. For
	 *  navigation and state keyed on the request (prev/next, an edit mode);
	 *  a sheet renders from `shownId`. */
	requestedId: () => string | undefined;
	/** The slug the sheet renders: `requestedId` while open, the closed
	 *  row's until its close transition has finished. A sheet that looks its
	 *  row up itself reads this, or it empties before the browser captures
	 *  it. */
	shownId: () => string | undefined;
	open: () => boolean;
	/** True while the sheet is open for a real row (a slug is selected) whose
	 *  data hasn't arrived from the list yet — distinct from create mode,
	 *  which has no slug at all. Drives each sheet's `loading` prop. */
	loading: () => boolean;
	/** True while the sheet is open in create mode (no slug selected). */
	creating: () => boolean;
	openRow: (row: Row) => void;
	openCreate: () => void;
	close: (shouldPop?: boolean) => void;
	/** Pass to the sheet's `prebuild`: true once an open was hinted. */
	prebuild: () => boolean;
	/** A sign the sheet is about to open (a row's hover intent, beside its
	 *  prefetch): the sheet builds its parts ahead, so its first open's
	 *  morph flies the row's values into them. */
	intend: () => void;
};

type SelectionState = {
	requestedId: Accessor<string | undefined>;
	setRequestedId: Setter<string | undefined>;
	open: Accessor<boolean>;
	setOpen: Setter<boolean>;
	isActive: () => boolean;
	/** Clears the selection after a close; the sheet keeps showing the row
	 *  it closes until its close transition has finished (`shownId`). */
	closeLocal: () => void;
	// Whether the current open sheet owns a history entry this hook pushed.
	// When true, `close()` pops that entry (matching the Back button); when
	// false — the sheet was opened by landing on a deep link — `close()` just
	// clears the param, never navigating out of the app. Not reactive: it
	// gates a navigation choice, it does not drive rendering.
	entry: { isOwned: boolean };
};

type InboundAction =
	| { kind: "ignore" }
	| { kind: "reset" }
	| { kind: "needTab"; slug: string }
	| { kind: "clearParam" }
	| { kind: "open"; id: string | undefined };

/** A LOADED list that lacks the slug: a genuine dead link, not a still-loading
 *  one. */
function isDeadLink<Row extends EntityRow>(
	slug: string,
	rows: Row[] | undefined,
	slugOf: (row: Row) => string
): boolean {
	return (
		slug !== CREATE_SLUG &&
		rows !== undefined &&
		!rows.some((row) => slugOf(row) === slug)
	);
}

function planInbound<Row extends EntityRow>(input: {
	wanted: unknown;
	rows: Row[] | undefined;
	isActive: boolean;
	isOpen: boolean;
	currentId: string | undefined;
	slugOf: (row: Row) => string;
}): InboundAction {
	const { wanted } = input;
	if (typeof wanted !== "string" || wanted === "") {
		// Param gone while open → closed by Back or by close(). Do not navigate
		// there (that would recurse); just reset. The synth-base effect bypasses
		// the router, so its paramless write never reaches here.
		return { kind: input.isOpen ? "reset" : "ignore" };
	}
	if (input.currentId === wanted) return { kind: "ignore" };
	if (!input.isActive) return { kind: "needTab", slug: wanted };
	// Open optimistically while the list is still loading — the sheet shows a
	// skeleton (`selected()` stays undefined) rather than waiting. Only bail
	// when a LOADED list lacks the id: that is a dead link, not a still-loading
	// one.
	if (isDeadLink(wanted, input.rows, input.slugOf)) {
		return { kind: "clearParam" };
	}
	return { kind: "open", id: wanted === CREATE_SLUG ? undefined : wanted };
}

// The param is the truth. Inbound: a `?param=<slug>` link (command palette
// or shared URL) opens that row optimistically, before the rows list has
// resolved — the sheet shows a skeleton (via `selected()` staying
// undefined) rather than waiting; only a LOADED list that lacks the id
// bails (a genuine dead link, not a still-loading one). Outbound: when the
// param goes empty while the sheet is open (Back button, or `close()`
// popping its entry), finalise the close here.
//
// Tracked deps are the param, the rows and `active` — NOT `requestedId`.
// `setParams` navigates via solid-router's `startTransition`, so the URL
// param lags a tick behind a same-batch local write; tracking `requestedId`
// would re-fire this effect on a stale value. Reading `requestedId()`
// untracked inside the callback still gates re-opens without being a
// re-trigger source.
function useInboundParameterSync<Row extends EntityRow>(context: {
	options: EntitySelectionOptions<Row>;
	params: SearchParameters;
	setParams: SetParams;
	navigate: Navigate;
	slugOf: (row: Row) => string;
	state: SelectionState;
	resetLocal: () => void;
}): void {
	const { options, params, setParams, state } = context;
	const clear = createParameterClearer(
		options.param,
		params,
		setParams,
		context.navigate
	);
	createEffect(
		on(
			[() => params[options.param], options.rows, state.isActive],
			([wanted, rows, isActive]) => {
				const action = planInbound({
					wanted,
					rows,
					isActive,
					isOpen: state.open(),
					currentId: state.requestedId(),
					slugOf: context.slugOf,
				});
				switch (action.kind) {
					case "reset": {
						context.resetLocal();
						break;
					}
					case "needTab": {
						options.onNeedTab?.(action.slug);
						break;
					}
					case "clearParam": {
						// A dead deep-link: the list has loaded and confirms the
						// slug doesn't exist (as opposed to still loading, which is
						// the optimistic-open path). Clear the stale param in
						// place so the URL doesn't keep pointing at a missing row
						// with no sheet and no further effect run. `wanted` came
						// from `params[opts.param]`, so it is already set here; the
						// guard just avoids a redundant write.
						if (params[options.param] !== undefined) clear();
						break;
					}
					case "open": {
						batch(() => {
							state.setRequestedId(action.id);
							state.setOpen(true);
						});
						break;
					}
					case "ignore": {
						break;
					}
				}
			}
		)
	);
}

/** Puts the list's own address behind the entry on screen, one step back, for
 *  Back to land on, and says whether it did. Not under a peek: the sheet's own
 *  entry is already there, and closing the peek has to land on it. */
function putListBehind(parameter: string, value: string): boolean {
	if (isUnderPushedOpen(parameter)) return false;
	const entry = window.history.state as { _depth?: number } | null;
	const url = new URL(window.location.href);
	url.searchParams.delete(parameter);
	window.history.replaceState(
		{ ...entry, _depth: (entry?._depth ?? 0) - 1 },
		"",
		url
	);
	url.searchParams.set(parameter, value);
	window.history.pushState(entry, "", url);
	return true;
}

// Cold inbound (a deep/shared link or a command-palette nav) lands with the
// param already set, on an entry this hook did not push. There is no
// paramless entry behind it, so the system Back button would leave the
// page (in a PWA, the app) instead of closing the sheet. Synthesize a base
// so Back returns to the list.
//
// Only once the router has settled: solid-router commits a navigation to
// `window.history` AFTER its transition, so while it is routing the window
// URL is still the previous page. Synthesizing then found no param there,
// skipped, and a palette pick from another page left Back pointing at that
// page.
//
// This must NOT go through the router: `setParams` emits a location change,
// and the intermediate paramless value would trip the close finaliser
// (empty param). Rewrite the history stack directly instead — replace the
// current entry with the paramless URL, then push the param back. The net
// URL is unchanged, so solid-router (which only reacts to `popstate` and its
// own `navigate`) never sees it. A real Back fires `popstate` → the router
// reads the paramless base → the finaliser closes the sheet. (`_depth` in
// `history.state` is solid-router's back/forward bookkeeping: the base goes one
// below the entry, or the router takes a Back onto it for no move at all and
// never asks the guards about what was typed in the sheet.) When the router is not window-bound (tests under MemoryRouter,
// SSR) the window URL never carries the param, so nothing is synthesized
// and close() clears the param in place.
//
// A pick made while already on this list (no sheet open) needs no base:
// the router pushed the param entry right on top of the list entry. Claim
// that entry instead, or Back would close the sheet and then stall on a
// second copy of the list. The same goes for a selection that mounts after
// an in-app push (the entry carries `pushedOpenState`): it has seen no
// earlier location, but the entry is its own to claim.
function useColdInboundHistoryBase(context: {
	param: string;
	params: SearchParameters;
	state: SelectionState;
}): void {
	const { param, params, state } = context;
	const isRouting = useIsRouting();
	const location = useLocation();
	// The location the param last changed FROM. Only a change of this
	// selection's own param moves it: a page that rewrites another param while
	// the sheet opens (Community puts the person's `?tab=` in the URL right
	// after `?person=` lands) must not make the list it came from look like
	// some other page.
	let previous: { pathname: string; search: string } | undefined;
	createEffect(
		on(
			() => ({
				pathname: location.pathname,
				search: location.search,
				value: params[param],
			}),
			(now, before) => {
				if (before !== undefined && now.value !== before.value)
					previous = {
						pathname: before.pathname,
						search: before.search,
					};
			},
			{ defer: true }
		)
	);
	// This assumes the param arrived by a router PUSH on top of the list entry.
	// A same-path write that sets the param with `replace: true` must not rely on
	// it: the hook would claim an entry it did not push.
	function cameFromThisList(): boolean {
		return (
			previous?.pathname === location.pathname &&
			!new URLSearchParams(previous.search).has(param)
		);
	}
	createEffect(() => {
		const wanted = params[param];
		if (
			isRouting() ||
			!state.open() ||
			state.entry.isOwned ||
			!state.isActive() ||
			typeof wanted !== "string" ||
			wanted === "" ||
			parameterInWindowUrl(param) !== wanted
		)
			return;
		if (cameFromThisList() || isPushedOpen(param)) {
			state.entry.isOwned = true;
			return;
		}
		// Once put there, we own the pushed param entry; close() pops it.
		state.entry.isOwned = putListBehind(param, wanted);
	});
}

/** Closes the sheet if the open row vanishes from a loaded list (deleted here
 *  or by someone else) rather than falling back to create mode. */
function closeOnVanish<Row extends EntityRow>(context: {
	rows: () => Row[] | undefined;
	requestedId: () => string | undefined;
	slugOf: (row: Row) => string;
	close: (shouldPop?: boolean) => void;
}): void {
	const { rows, requestedId, slugOf } = context;
	// The page may be left before the judging microtask runs; the URL it
	// would write is then the next page's.
	let isDisposed = false;
	onCleanup(() => {
		isDisposed = true;
	});
	createEffect(() => {
		const id = requestedId();
		if (id === undefined || !isDeadLink(id, rows(), slugOf)) return;
		// Judged a microtask later: lists fed by separate queries reach the
		// app one after the other, so a row that moved between two of them is
		// briefly in neither. Still absent once they have all landed is a
		// real vanish.
		queueMicrotask(() => {
			if (
				isDisposed ||
				requestedId() !== id ||
				!isDeadLink(id, rows(), slugOf)
			)
				return;
			// In place, no history traversal: the row vanished (often a remote
			// delete), which is not the user navigating.
			context.close(false);
		});
	});
}

function createSelectionActions<Row extends EntityRow>(context: {
	param: string;
	setParams: SetParams;
	navigate: Navigate;
	slugOf: (row: Row) => string;
	state: SelectionState;
}): Pick<EntitySelectionApi<Row>, "close" | "openCreate" | "openRow"> {
	const { param, setParams, slugOf, state } = context;
	const { open, setOpen, setRequestedId, isActive } = state;

	// Open-from-closed pushes exactly one history entry the Back button can pop;
	// stepping to another row while already open replaces it, so a browse
	// session never stacks `?param=` states. No-op when the selection is not
	// active (a background tab must not write the URL).
	function writeParameter(value: string): void {
		if (!isActive()) return;
		if (open()) {
			// The replaced entry keeps its pushed-open marker, so it stays
			// identifiable as one the app pushed.
			setParams(
				{ [param]: value },
				{
					replace: true,
					state: isPushedOpen(param)
						? pushedOpenState(param)
						: undefined,
				}
			);
		} else {
			setParams({ [param]: value }, { replace: false });
			state.entry.isOwned = true;
		}
	}

	// `shouldPop` (default true) is the user dismissing the sheet itself —
	// Escape, backdrop, the close button — which pops the entry the open pushed
	// so the history stack stays clean. Pass `false` for a programmatic close
	// that is part of a DIFFERENT navigation already in flight — a tab switch
	// writes the new tab URL right after closing its sheets, and a
	// `navigate(-1)` there would traverse history mid-switch and race that
	// write, landing back on the old tab. A non-pop close just clears local
	// state and the param in place.
	function close(shouldPop = true): void {
		if (!open()) return;
		if (shouldPop && state.entry.isOwned && isActive()) {
			// Pop the entry this hook pushed. The inbound param effect finalises
			// local state once the param clears; the Forward button can bring
			// the sheet back.
			context.navigate(-1);
			return;
		}
		// Either we own no entry (opened by landing on a deep link), or this is
		// a non-pop programmatic close. Clear local state, and the param in
		// place — but only while this selection still owns the URL (an inactive
		// tab must not stomp another tab's param). Never navigate out of the app.
		batch(() => {
			state.closeLocal();
			if (isActive()) {
				setParams({ [param]: undefined }, { replace: true });
			}
		});
		state.entry.isOwned = false;
	}

	function openCreate(): void {
		// URL-linked via the `new` sentinel so Back closes it. `requestedId`
		// stays undefined → `selected()` is undefined → the create form renders.
		writeParameter(CREATE_SLUG);
		batch(() => {
			setRequestedId(undefined);
			setOpen(true);
		});
	}

	function openRow(row: Row): void {
		const slug = slugOf(row);
		// `writeParam` reads `open()` to choose push vs replace, so call it
		// before flipping `open` true.
		writeParameter(slug);
		batch(() => {
			setRequestedId(slug);
			setOpen(true);
		});
	}

	return { close, openCreate, openRow };
}

/**
 * Sheet open/close/URL selection, generalised from the proven EventsPage
 * behavior: a live id→row lookup (never the row snapshot), an inbound
 * `?param=` link that opens optimistically — before the rows list has
 * loaded, the sheet shows a skeleton until the row arrives, and only bails
 * once a LOADED list confirms the id is missing — and a close-on-vanish
 * guard.
 *
 * The URL search param is the single source of truth for open/closed, so the
 * system Back button closes the sheet instead of leaving the page. Opening
 * from closed PUSHES one history entry; stepping row→row REPLACES (never
 * stacks); closing pops the pushed entry so the URL, the Forward button and
 * Back all agree. A sheet reached by landing cold on a deep link has no entry
 * behind it, so it synthesizes a paramless base (in the browser) — Back returns
 * to the list rather than leaving the app.
 */
export function createEntitySelection<Row extends EntityRow>(
	options: EntitySelectionOptions<Row>
): EntitySelectionApi<Row> {
	const [params, setParams] = useSearchParams();
	const navigate = useNavigate();
	const slugOf = options.slugOf ?? ((row: Row) => row._id);
	function isActive(): boolean {
		return options.active?.() ?? true;
	}

	// The slug, not the row: looked up live each render so an edit made in the
	// sheet (or a fresher server copy) shows immediately instead of freezing
	// on the snapshot taken when it opened.
	const [requestedId, setRequestedId] = createSignal<string>();
	const [open, setOpen] = createSignal(false);
	/** The id the sheet shows: the selection's while open, and after a
	 *  close the row it closed on until its morph back into the row has
	 *  finished. Closing clears the selection in the same tick, and the
	 *  sheet would otherwise re-render as the create form ("New task")
	 *  before the browser captured it. */
	const shownId = createMorphHold(requestedId, open);
	const [prebuild, setPrebuild] = createSignal(false);
	const state: SelectionState = {
		requestedId,
		setRequestedId,
		open,
		setOpen,
		isActive,
		closeLocal: () => {
			batch(() => {
				setOpen(false);
				setRequestedId(undefined);
			});
		},
		entry: { isOwned: false },
	};

	/** Looked up from the shown id: the sheet's, held through a close. */
	function selected(): Row | undefined {
		const id = shownId();
		return id === undefined || id === CREATE_SLUG
			? undefined
			: options.rows()?.find((row) => slugOf(row) === id);
	}

	function loading(): boolean {
		return requestedId() !== undefined && selected() === undefined;
	}

	function creating(): boolean {
		return open() && requestedId() === undefined;
	}

	// Clear only local state — never touches history. The single close
	// finaliser, reached both by the system Back button (which pops the param)
	// and by `close()`'s `navigate(-1)` (which pops it too). Navigating here
	// would recurse, so it must not.
	function resetLocal(): void {
		state.closeLocal();
		state.entry.isOwned = false;
	}

	useInboundParameterSync({
		options,
		params,
		setParams,
		navigate,
		slugOf,
		state,
		resetLocal,
	});
	useColdInboundHistoryBase({ param: options.param, params, state });

	const { close, openCreate, openRow } = createSelectionActions({
		param: options.param,
		setParams,
		navigate,
		slugOf,
		state,
	});

	closeOnVanish({ rows: options.rows, requestedId, slugOf, close });

	return {
		selected,
		requestedId,
		shownId,
		open,
		loading,
		creating,
		openRow,
		openCreate,
		close,
		prebuild,
		intend: () => setPrebuild(true),
	};
}

/** What a page hands the tab (or tabs) its selection drives. Derived from the
 *  hook itself so the shape can never drift from it. */
export type EntitySelection<Row extends EntityRow> = ReturnType<
	typeof createEntitySelection<Row>
>;
