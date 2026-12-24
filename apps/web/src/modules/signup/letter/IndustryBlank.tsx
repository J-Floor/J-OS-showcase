import { Combobox, createListCollection } from "@ark-ui/solid/combobox";
import { createMemo, createSignal, For, Show, type JSX } from "solid-js";
import { Portal } from "solid-js/web";

import {
	optionLabel,
	verticalOptions,
	type Vertical,
} from "../../../shared/venture/options.ts";

import styles from "./IndustryBlank.module.scss";

type IndustryBlankProps = {
	value: Vertical[];
	onValue: (value: Vertical[]) => void;
	after?: string | undefined;
	invalid?: boolean | undefined;
	describedBy?: string | undefined;
};

const PLACEHOLDER = "pick one or more industries";
const NOTHING_FOUND = "Nothing matches. Pick Other.";

function labelOf(value: Vertical): string {
	return optionLabel(verticalOptions, value);
}

/** Whether an industry's label contains the search, ignoring case. */
function matches(label: string, search: string): boolean {
	// oxlint-disable-next-line eslint/no-restricted-properties -- matching a typed search, not showing text
	return label.toLowerCase().includes(search.trim().toLowerCase());
}

/** Scrolls the options until `option` is in view. One under the pointer stays
 *  where it is, or the list would move away from the pointer. */
function showOption(option: Element | null) {
	if (option?.matches(":hover") === false)
		option.scrollIntoView({ block: "nearest" });
}

/** The list that opens under the paragraph: the search and the options. */
function IndustryList(props: {
	found: typeof verticalOptions;
	listRef: (element: HTMLDivElement) => void;
}): JSX.Element {
	return (
		<Portal>
			<Combobox.Positioner class={styles.positioner}>
				<Combobox.Content
					class={styles.list}
					aria-label="Industry / vertical"
					data-theme="light"
				>
					<Combobox.Input
						class={styles.find}
						aria-label="Search industries"
						placeholder="Search industries"
					/>
					<Combobox.List
						ref={props.listRef}
						class={styles.options}
						aria-label="Industries"
					>
						<For each={props.found}>
							{(option) => (
								<Combobox.Item
									item={option}
									class={styles.option}
								>
									<Combobox.ItemText>
										{option.label}
									</Combobox.ItemText>
									<Combobox.ItemIndicator>
										✓
									</Combobox.ItemIndicator>
								</Combobox.Item>
							)}
						</For>
					</Combobox.List>
					<Combobox.Empty class={styles.none}>
						{NOTHING_FOUND}
					</Combobox.Empty>
				</Combobox.Content>
			</Combobox.Positioner>
		</Portal>
	);
}

/** The blank in the sentence: a button that shows the picks. */
function IndustryTrigger(
	props: Pick<IndustryBlankProps, "value" | "invalid" | "describedBy">
): JSX.Element {
	function chosen() {
		return props.value.map(labelOf).join(", ");
	}
	/** The name a screen reader hears: the label, that it is required, and
	 *  what is picked. The button's text is the same, for sighted readers. */
	function name() {
		const picked = chosen();
		return `Industry / vertical, required: ${picked === "" ? "none picked" : picked}`;
	}
	return (
		<Combobox.Trigger
			focusable
			class={styles.trigger}
			data-empty={props.value.length === 0 || undefined}
			aria-label={name()}
			aria-invalid={props.invalid ? "true" : "false"}
			aria-describedby={props.describedBy}
		>
			<Show when={props.value.length > 0} fallback={PLACEHOLDER}>
				{chosen()}
			</Show>
		</Combobox.Trigger>
	);
}

/**
 * The industries, as a sentence's blank: Ark's combobox with its input inside
 * the list. The blank shows the picks and opens the list, which stays open
 * while several are picked.
 */
export function IndustryBlank(props: IndustryBlankProps): JSX.Element {
	const [query, setQuery] = createSignal("");
	let unit: HTMLSpanElement | undefined;
	let list: HTMLDivElement | undefined;
	/** The sentence's paragraph, which the list spans, so it is as wide as
	 *  the text it belongs to. */
	function paragraph(): HTMLElement | null {
		return unit?.closest<HTMLElement>("[data-paragraph]") ?? null;
	}
	const found = createMemo(() =>
		verticalOptions.filter((option) => matches(option.label, query()))
	);
	const collection = createMemo(() =>
		createListCollection({ items: found() })
	);

	return (
		<span class={styles.unit} ref={unit}>
			<Combobox.Root
				asChild={(rootProps) => (
					<span {...rootProps({ class: styles.root })}>
						<IndustryTrigger
							value={props.value}
							invalid={props.invalid}
							describedBy={props.describedBy}
						/>
						<IndustryList
							found={found()}
							listRef={(element) => {
								list = element;
							}}
						/>
					</span>
				)}
				multiple
				lazyMount
				composite={false}
				collection={collection()}
				value={props.value}
				onValueChange={(details) => {
					props.onValue(details.items.map((item) => item.value));
				}}
				onInputValueChange={(details) => {
					setQuery(details.inputValue);
				}}
				// Ark scrolls to the picked option as the list opens, but on
				// the first opening it misses the moves that follow.
				scrollToIndexFn={(details) => {
					showOption(details.getElement());
				}}
				onHighlightChange={() => {
					requestAnimationFrame(() => {
						showOption(
							list?.querySelector("[data-highlighted]") ?? null
						);
					});
				}}
				inputBehavior="autohighlight"
				selectionBehavior="clear"
				positioning={{
					placement: "bottom-start",
					gutter: 8,
					sameWidth: true,
					fitViewport: true,
					getAnchorElement: paragraph,
				}}
			/>
			{props.after}
		</span>
	);
}
