import { Key } from "@solid-primitives/keyed";
import {
	type Accessor,
	createContext,
	createMemo,
	createSignal,
	For,
	type JSX,
	onCleanup,
	Show,
	untrack,
	useContext,
} from "solid-js";

import { List } from "../components/List/List.tsx";

import { createListWindow, type ListWindow } from "./listWindow.ts";
import type { GroupPart, OptionPart } from "./optionCollection.ts";
import styles from "./optionsList.module.scss";

const ESTIMATED_OPTION_HEIGHT = 41;

type VirtualOption = { index: number; value: string };

/** The windowed option list a Root sets up once (`virtualize` is read at setup). */
export type VirtualOptionsWindow = {
	/** For the Ark Root's `scrollToIndexFn`. Scrolls the mounted list, if any. */
	scrollToIndexFn: (details: {
		index: number;
		immediate?: boolean | undefined;
	}) => void;
	/** The options the list windows, in order. */
	options: Accessor<VirtualOption[]>;
	/** Called by the mounted list. A window is made when its list mounts,
	 *  because the scroll box it measures exists only then (the popup mounts
	 *  on open). Returns the list's cleanup: it clears the window only while
	 *  the window is still this list's. */
	attach: (list: ListWindow<VirtualOption>) => () => void;
};

/** The windowed list a Root sets up, when it windows. Read once, at setup:
 *  whether the list windows is fixed for its lifetime. */
export function windowedOptions(
	virtualize: boolean | undefined,
	collection: Accessor<{ items: readonly { value: string }[] }>
): VirtualOptionsWindow | undefined {
	if (!virtualize) return undefined;
	const options = createMemo(() =>
		collection().items.map((record, index): VirtualOption => ({
			index,
			value: record.value,
		}))
	);
	const [list, setList] = createSignal<ListWindow<VirtualOption> | undefined>(
		undefined
	);

	return {
		options,
		attach: (next) => {
			setList(next);
			return () => {
				if (untrack(list) === next) setList(undefined);
			};
		},
		scrollToIndexFn: ({ index, immediate }) => {
			function scroll(): void {
				untrack(list)?.scrollToIndex(index);
			}
			// Ark asks for a scroll in the same tick it changes the highlight,
			// before the row it scrolls to is rendered. Deferring lets the
			// window catch up first.
			if (immediate) {
				scroll();
				return;
			}
			queueMicrotask(scroll);
		},
	};
}

type VirtualRow = { posinset: number; setsize: number };

const VirtualRowContext = createContext<VirtualRow | undefined>(undefined);

/** The ARIA position of the row an option renders in, for `aria-posinset` and
 *  `aria-setsize`. Read where the row renders: a windowed list provides its
 *  position in the list, an unwindowed one none (so both are undefined). */
export function virtualRowAria(): {
	"aria-posinset"?: number | undefined;
	"aria-setsize"?: number | undefined;
} {
	const row = useContext(VirtualRowContext);
	return {
		get "aria-posinset"() {
			return row?.posinset;
		},
		get "aria-setsize"() {
			return row?.setsize;
		},
	};
}

/** The listbox's `List.Root`, windowed: spacers, measured rows, one row per
 *  visible value. */
function VirtualOptions(props: {
	listProps: JSX.HTMLAttributes<HTMLDivElement>;
	options: VirtualOptionsWindow;
	/** The row's content, as an accessor: the row re-renders only when it changes. */
	renderOption: (value: string) => () => JSX.Element;
}): JSX.Element {
	// The window is set up once with the Root: read it untracked, as one object.
	const windowed = untrack(() => props.options);
	const list = createListWindow(
		() => windowed.options(),
		(option) => option.value,
		ESTIMATED_OPTION_HEIGHT
	);
	onCleanup(windowed.attach(list));

	return (
		<List.Root
			{...props.listProps}
			role={props.listProps.role ?? "presentation"}
			ref={(element: HTMLElement) => {
				list.scrollRef(element);
				list.listRef(element);
			}}
			class={styles.windowed}
			style={{
				"--options-pad-top": `${String(list.padTop())}px`,
				"--options-pad-bottom": `${String(list.padBottom())}px`,
			}}
		>
			<Key each={list.visible()} by="value">
				{(option) => {
					// The Key's key is the value, so a row's value never changes.
					// It is read once, untracked: the option objects are rebuilt on
					// every filter change, and a tracked read would re-render every
					// surviving row. Only the row's part (and its aria getters, which
					// read `option()` lazily) follow the filter.
					const content = props.renderOption(
						untrack(() => option().value)
					);
					return (
						<div
							class={styles.row}
							data-index={option().index}
							ref={list.measure}
						>
							<VirtualRowContext.Provider
								value={{
									// Getters, not a snapshot: a surviving row keeps
									// its Key entry while the filter moves its place
									// and the count.
									get posinset() {
										return option().index + 1;
									},
									get setsize() {
										return props.options.options().length;
									},
								}}
							>
								{content()}
							</VirtualRowContext.Provider>
						</div>
					);
				}}
			</Key>
		</List.Root>
	);
}

/** The row renderer of a windowed list: each value's part, found by value. The
 *  value-to-part map is built only here, the one path that looks a row up by value. */
function windowedRows(
	parts: () => (OptionPart | GroupPart)[]
): (value: string) => () => JSX.Element {
	const partByValue = createMemo(() => {
		const byValue = new Map<string, OptionPart>();
		for (const part of parts()) {
			if (part.kind === "option") byValue.set(part.record().value, part);
		}
		return byValue;
	});
	return (value) => {
		// A row's own memo: it changes only when the part for its value
		// does, so other parts moving does not re-render the row.
		const part = createMemo(() => partByValue().get(value));
		return () => {
			const found = part();
			return untrack(() => found?.render());
		};
	};
}

/** The listbox's list of a Root's parts: windowed when the Root windows it,
 *  otherwise every part in order. */
export function OptionsList(props: {
	listProps: JSX.HTMLAttributes<HTMLDivElement>;
	parts: (OptionPart | GroupPart)[];
	/** Set when the Root windows the list. */
	virtual: VirtualOptionsWindow | undefined;
}): JSX.Element {
	// `virtual` is read once here: it never changes after setup.
	const virtual = untrack(() => props.virtual);
	return (
		<Show
			when={virtual}
			fallback={
				// The listbox owns the semantics: the rows are Ark's options, so the
				// list inside only lays them out.
				<List.Root
					{...props.listProps}
					role={props.listProps.role ?? "presentation"}
				>
					<For each={props.parts}>{(part) => part.render()}</For>
				</List.Root>
			}
		>
			{(options) => (
				<VirtualOptions
					listProps={props.listProps}
					options={options()}
					renderOption={windowedRows(() => props.parts)}
				/>
			)}
		</Show>
	);
}
