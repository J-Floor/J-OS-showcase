import {
	Chip,
	Combobox,
	DatePicker,
	IconButton,
	SearchInput,
	Segment,
	ToggleChip,
} from "@j-os/design-system";
import {
	type Accessor,
	createEffect,
	createSignal,
	For,
	on,
	onCleanup,
	Show,
	type JSX,
	untrack,
} from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import {
	ACTIVITY_PAGES,
	type ActivityModule,
	modulesOf,
} from "../../../convex/lib/activity/kinds.ts";
import { displayName } from "../../../convex/lib/names.ts";
import { useQuery } from "../data/useQuery.ts";

import styles from "./LogFilters.module.scss";
import type { LogUrlFilter } from "./logLinks.ts";
import {
	ALL_PAGES,
	dayOf,
	fromOfDay,
	lastDayOf,
	type LogPatch,
	toOfDay,
} from "./logModel.ts";
import { MODULE_LABEL, PAGE_LABEL } from "./moduleLabels.ts";

/** How long a typed search waits before it reaches the URL. */
const SEARCH_DEBOUNCE_MS = 300;

/** The chip text for an entity or a person until its name has loaded. */
const ENTITY_CHIP_LABEL = "One item's log";
const PERSON_CHIP_LABEL = "One person's activity";
/** The actor a URL names who is not on the roster (a removed account). */
const UNLISTED_ACTOR = { firstName: "Unlisted", lastName: "person" };

/** One person the actor picker and the person chip can name. */
export type LogPerson = Pick<Doc<"people">, "_id" | "firstName" | "lastName">;

/** `replace` swaps the current history entry instead of pushing one. Only
 *  the search uses it: each keystroke pause is not a step back. */
export type LogChangeOptions = { replace?: boolean };

type LogFiltersProps = {
	url: Accessor<LogUrlFilter>;
	/** Everyone an actor can be: the members and guests rosters. */
	people: Accessor<LogPerson[] | undefined>;
	onChange: (patch: LogPatch, options?: LogChangeOptions) => void;
	/** Leaves out the page segment and the module chips: a view pinned to one module. */
	hideModules?: boolean;
};

/** The log's controls. Each one reads the URL and writes it back through
 *  `onChange`, so the URL is the only state, except the search draft. */
export function LogFilters(props: LogFiltersProps): JSX.Element {
	function searching(): boolean {
		return props.url().q !== undefined;
	}
	return (
		<div class={styles.filters}>
			<div class={styles.row}>
				<SearchDraft url={props.url} onChange={props.onChange} />
				<ActorPicker
					url={props.url}
					people={props.people}
					onChange={props.onChange}
				/>
				<DatePicker
					label="From"
					value={dateOf(props.url().from)}
					disabled={searching()}
					disabledReason="Off while searching"
					allowClearing
					onValueChange={(day) => {
						props.onChange({
							from: day === null ? undefined : fromOfDay(day),
						});
					}}
				/>
				<DatePicker
					label="To"
					value={dateOf(props.url().to, true)}
					disabled={searching()}
					disabledReason="Off while searching"
					allowClearing
					onValueChange={(day) => {
						props.onChange({
							to: day === null ? undefined : toOfDay(day),
						});
					}}
				/>
			</div>
			<Show when={props.hideModules !== true}>
				<PageFilter url={props.url} onChange={props.onChange} />
			</Show>
			<Show when={props.url().entity} keyed>
				{(entity) => (
					<EntityChip
						entity={entity}
						onClear={() => {
							props.onChange({ entity: undefined });
						}}
					/>
				)}
			</Show>
			<Show when={props.url().person} keyed>
				{(person) => (
					<ClearChip
						label={() => personLabel(props.people(), person)}
						onClear={() => {
							props.onChange({ person: undefined });
						}}
					/>
				)}
			</Show>
		</div>
	);
}

/** The entity's name from the backend's newest row for it. The query runs
 *  only while the chip is mounted. */
function EntityChip(props: {
	entity: string;
	onClear: () => void;
}): JSX.Element {
	const label = useQuery(
		api.log.entityLabel,
		() => ({ entity: props.entity }),
		{ keepPreviousData: false }
	);
	return (
		<ClearChip
			label={() => label.data() ?? ENTITY_CHIP_LABEL}
			onClear={props.onClear}
		/>
	);
}

/** The person's name from the roster, or the generic text when not listed. */
function personLabel(people: LogPerson[] | undefined, person: string): string {
	const found = people?.find((row) => row._id === person);
	return found === undefined
		? PERSON_CHIP_LABEL
		: `${found.firstName} ${found.lastName}`;
}

/** A filter chip that names what it filters and clears it. */
function ClearChip(props: {
	label: () => string;
	onClear: () => void;
}): JSX.Element {
	return (
		<Chip class={styles.clearChip}>
			<span>{props.label()}</span>
			<IconButton tooltipLabel="Clear filter" onClick={props.onClear}>
				close
			</IconButton>
		</Chip>
	);
}

/** The ISO day a `from` (or, with `isLast`, a `to`) shows in its picker. */
function dateOf(ms: number | undefined, isLast = false): string | null {
	if (ms === undefined) return null;
	return isLast ? lastDayOf(ms) : dayOf(ms);
}

/** The actor picker over the whole roster. A URL actor missing from the
 *  roster is still offered, so the picker never shows an empty value. */
function ActorPicker(props: {
	url: Accessor<LogUrlFilter>;
	people: Accessor<LogPerson[] | undefined>;
	onChange: (patch: LogPatch, options?: LogChangeOptions) => void;
}): JSX.Element {
	// Someone is "unlisted" only once the roster has loaded without them:
	// while it loads, every actor would look unlisted.
	function options(): LogPerson[] {
		const roster = props.people();
		if (roster === undefined) return [];
		const actor = props.url().actor;
		if (actor === undefined || roster.some((row) => row._id === actor))
			return roster;
		return [...roster, { _id: actor, ...UNLISTED_ACTOR }];
	}
	function actor(): Id<"people">[] {
		const current = props.url().actor;
		return current === undefined ? [] : [current];
	}
	return (
		<div class={styles.actor}>
			<Combobox.Root
				label="Actor"
				labelHidden
				virtualize
				placeholder="Anyone"
				allowClearing
				value={actor()}
				onValueChange={(details) => {
					const picked = details.value[0] as Id<"people"> | undefined;
					props.onChange({ actor: picked });
				}}
			>
				<For each={options()}>
					{(person) => (
						<Combobox.Option
							value={person._id}
							label={displayName(person)}
						>
							{displayName(person)}
						</Combobox.Option>
					)}
				</For>
				<Combobox.Empty>
					{props.people() === undefined
						? "Loading people…"
						: "No one matches"}
				</Combobox.Empty>
			</Combobox.Root>
		</div>
	);
}

/** The search box. Typing sets a draft; after the pause the draft reaches
 *  `q` (replacing the history entry). A `q` set elsewhere refills the draft,
 *  unless the draft already means it: a trailing space is not a change. */
function SearchDraft(props: {
	url: Accessor<LogUrlFilter>;
	onChange: (patch: LogPatch, options?: LogChangeOptions) => void;
}): JSX.Element {
	const [draft, setDraft] = createSignal(untrack(() => props.url().q ?? ""));
	createEffect(
		on(
			() => props.url().q ?? "",
			(text) => {
				if (text !== draft().trim()) setDraft(text);
			},
			{ defer: true }
		)
	);
	createEffect(
		on(
			draft,
			(text) => {
				const timer = setTimeout(() => {
					const next = text.trim() === "" ? undefined : text.trim();
					if (next !== props.url().q)
						props.onChange({ q: next }, { replace: true });
				}, SEARCH_DEBOUNCE_MS);
				onCleanup(() => {
					clearTimeout(timer);
				});
			},
			{ defer: true }
		)
	);
	return (
		<SearchInput
			label="Search the log"
			labelHidden
			placeholder="Search the log"
			value={draft()}
			onValueChange={setDraft}
		/>
	);
}

/** The page segment, then the chips of the page's modules when it has more
 *  than one: one module at a time. The segment scrolls sideways on a phone. */
function PageFilter(props: {
	url: Accessor<LogUrlFilter>;
	onChange: (patch: LogPatch) => void;
}): JSX.Element {
	function modules(): ActivityModule[] {
		const page = props.url().page;
		return page === undefined ? [] : modulesOf(page);
	}
	return (
		<>
			<div class={styles.chips}>
				<Segment.Root
					aria-label="Page"
					orientation="horizontal"
					value={props.url().page ?? ALL_PAGES}
					onValueChange={(details) => {
						const page = ACTIVITY_PAGES.find(
							(value) => value === details.value
						);
						props.onChange({ page });
					}}
				>
					<Segment.Item value={ALL_PAGES}>All</Segment.Item>
					<For each={ACTIVITY_PAGES}>
						{(page) => (
							<Segment.Item value={page}>
								{PAGE_LABEL[page]}
							</Segment.Item>
						)}
					</For>
				</Segment.Root>
			</div>
			<Show when={modules().length > 1}>
				<div class={styles.moduleChips}>
					<For each={modules()}>
						{(module) => (
							<ToggleChip
								isPressed={props.url().module === module}
								onPressedChange={(pressed) => {
									props.onChange({
										module: pressed ? module : undefined,
									});
								}}
							>
								{MODULE_LABEL[module]}
							</ToggleChip>
						)}
					</For>
				</div>
			</Show>
		</>
	);
}
