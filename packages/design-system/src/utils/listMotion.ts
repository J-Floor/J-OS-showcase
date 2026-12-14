/**
 * A list's collapse or expand, as a View Transition through the coordinator
 * (utils/viewTransition.ts). Before the toggle every row and group header on
 * screen takes a name; after it, the new state's on-screen rows take theirs.
 * A row on both sides glides to its new place; a collapsing group's rows
 * (old side only) slide up under their header as they fade, an expanding
 * group's (new side only) slide down out from under it (styles/
 * viewTransition.scss). The coordinator clears the names when the transition
 * finishes.
 *
 * The caller says which elements are rows (`rows`, a selector of the list's
 * direct children) and what name each takes (`nameOf`). Instant, as before,
 * while another transition runs (a morph's animation would be cut short),
 * under reduced motion, without the API, or with no row on screen.
 */
import { LIST_ROW_CLIP_VAR } from "./morphNames.ts";
import {
	type TransitionName,
	activeTransition,
	canAnimate,
	listGroupName,
	listRowName,
	viewTransition,
} from "./viewTransition.ts";
import { visibleRect } from "./visibleArea.ts";

/** A group header row, carrying its group's key. */
export const GROUP_KEY_ATTR = "data-group-key";

/** Sub-pixel slack: a row this close to fully on screen counts as fully. */
const VISIBLE_SLACK_PX = 1;

/** How far inside a row's visible edges its cover is probed. */
const PROBE_INSET_PX = 1;

type Named = [HTMLElement, TransitionName];

/** All of the row's height is on screen (its width may be cut by the list's
 *  sideways scroll, which the clip var handles). A snapshot ignores its
 *  ancestors' clipping, so a row half scrolled out of its box would paint
 *  outside it. */
function isOnScreen(row: HTMLElement): boolean {
	const box = row.getBoundingClientRect();
	return visibleRect(row).height >= box.height - VISIBLE_SLACK_PX;
}

/** Nothing sits over the row: a snapshot paints above the whole page, so a
 *  row under the sticky head, an app bar or a floating bar would show
 *  through it. Probed at the visible part's corners and centre. */
function isUncovered(row: HTMLElement): boolean {
	if (typeof document.elementFromPoint !== "function") return true;
	const visible = visibleRect(row);
	const xs = [
		visible.left + PROBE_INSET_PX,
		visible.left + visible.width / 2,
		visible.right - PROBE_INSET_PX,
	];
	const ys = [visible.top + PROBE_INSET_PX, visible.bottom - PROBE_INSET_PX];
	return xs.every((x) =>
		ys.every((y) => {
			const hit = document.elementFromPoint(x, y);
			return hit === null || row.contains(hit);
		})
	);
}

/** The list's rows that have a name and are on screen. */
function* namedRowsOnScreen(
	list: HTMLElement,
	rows: string,
	nameOf: (row: HTMLElement) => TransitionName | undefined
): Generator<Named> {
	for (const row of list.querySelectorAll<HTMLElement>(rows)) {
		const name = nameOf(row);
		if (name && isOnScreen(row)) yield [row, name];
	}
}

/** The old state: the named rows on screen and uncovered, and the ones on
 *  screen but covered. */
function oldState(
	list: HTMLElement,
	rows: string,
	nameOf: (row: HTMLElement) => TransitionName | undefined
): {
	named: Named[];
	covered: Set<HTMLElement>;
} {
	const named: Named[] = [];
	const covered = new Set<HTMLElement>();
	for (const entry of namedRowsOnScreen(list, rows, nameOf)) {
		if (isUncovered(entry[0])) named.push(entry);
		else covered.add(entry[0]);
	}
	return { named, covered };
}

/**
 * The new state: the named rows on screen, but for those covered in the old
 * state. Hit testing finds only `<html>` while a transition's update runs, so
 * covers are not probed again. A toggle moves no row under the sticky head or
 * an app bar: the rows above the clicked header stay put, the rest stay below
 * it.
 */
function newState(
	list: HTMLElement,
	rows: string,
	nameOf: (row: HTMLElement) => TransitionName | undefined,
	covered: Set<HTMLElement>
): Named[] {
	return [...namedRowsOnScreen(list, rows, nameOf)].filter(
		([row]) => !covered.has(row)
	);
}

/** The inset cutting a row's snapshot to the list's visible width. Every row
 *  of one list spans the same width, so one value serves them all. */
function sideClip(row: HTMLElement): string {
	const box = row.getBoundingClientRect();
	const visible = visibleRect(row);
	const left = Math.max(0, visible.left - box.left);
	const right = Math.max(0, box.right - visible.right);
	return `inset(0px ${String(right)}px 0px ${String(left)}px)`;
}

/**
 * The name function for a list whose rows carry their id in `rowIdAttribute` and
 * whose group headers carry their key in {@link GROUP_KEY_ATTR}. A row takes
 * `jf-list-row-` and its id; a header `jf-list-group-` and its key. A
 * row's id attribute must be unique in the list, since a name held twice
 * skips the whole transition.
 */
export function nameByAttributes(
	rowIdAttribute: string
): (row: HTMLElement) => TransitionName | undefined {
	return (row) => {
		const id = row.getAttribute(rowIdAttribute);
		if (id !== null) return listRowName(id);
		const key = row.getAttribute(GROUP_KEY_ATTR);
		return key === null ? undefined : listGroupName(key);
	};
}

type ListToggle = {
	/** The list element whose rows move (a `<tbody>`, a `<ul>`). */
	list: HTMLElement | null;
	/** A selector for the list's rows, relative to the list (for example
	 *  `":scope > tr"`). */
	rows: string;
	/** The name each row takes, or none for a row that does not move. */
	nameOf: (row: HTMLElement) => TransitionName | undefined;
	/** The toggle collapses its group (else it expands it). */
	isCollapsing: boolean;
	/** The state change itself. */
	toggle: () => void;
};

/**
 * Runs `toggle` as a transition of the named rows of `list`. Without motion
 * (see the file comment) it just runs `toggle`.
 */
export function toggleListWithMotion({
	list,
	rows,
	nameOf,
	isCollapsing,
	toggle,
}: ListToggle): void {
	if (!list || !canAnimate() || activeTransition() !== undefined) {
		toggle();
		return;
	}
	const { named: before, covered } = oldState(list, rows, nameOf);
	const first = before.at(0);
	if (!first) {
		toggle();
		return;
	}
	const root = document.documentElement;
	const clip = sideClip(first[0]);
	// Read only by the snapshots' rules, so the page paints nothing new
	// before the old snapshot.
	root.style.setProperty(LIST_ROW_CLIP_VAR, clip);
	void viewTransition(
		(scope) => {
			// The new state names what is on screen then; a row that was
			// but no longer is leaves as an old-side-only row.
			for (const [row] of before) scope.unname(row);
			toggle();
			scope.beforeSnapshot(() => {
				for (const [row, name] of newState(
					list,
					rows,
					nameOf,
					covered
				)) {
					scope.name(row, name);
				}
			});
		},
		{
			kind: isCollapsing ? "list-collapse" : "list-expand",
			names: before,
		}
	).then(() => {
		if (root.style.getPropertyValue(LIST_ROW_CLIP_VAR) === clip) {
			root.style.removeProperty(LIST_ROW_CLIP_VAR);
		}
	});
}
