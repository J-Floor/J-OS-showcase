import { createSignal, For, onMount, Show } from "solid-js";

import styles from "./MobileOptions.module.scss";
import {
	choices,
	initialState,
	type OptionEvent,
	type Options,
	transition,
} from "./optionsMachine.ts";

const sectionLabels = {
	space: "Space",
	backers: "Backers",
	events: "Events",
} as const;

function sectionElement(section: string): Element | null {
	if (section === "space") return document.getElementById("mission");
	if (section === "events") return document.querySelector("section#events");
	return document.getElementById("backers-title")?.closest("section") ?? null;
}

function writeRoot(options: Options) {
	const root = document.querySelector("[data-site-root]");
	if (!root) return;
	for (const [section, option] of Object.entries(options))
		root.setAttribute(`data-${section}`, option);
}

function writeUrl(options: Options) {
	const params = new URLSearchParams(window.location.search);
	for (const [section, option] of Object.entries(options))
		params.set(section, option);
	window.history.replaceState(
		null,
		"",
		`${window.location.pathname}?${params.toString()}${window.location.hash}`
	);
}

function OptionGroup(props: {
	section: keyof typeof choices;
	chosen: string;
	onSelect: (section: string, option: string) => void;
}) {
	return (
		<div
			class={styles.group}
			role="group"
			aria-label={sectionLabels[props.section]}
		>
			<span class={styles.label} aria-hidden="true">
				{sectionLabels[props.section]}
			</span>
			<For each={choices[props.section]}>
				{(option) => (
					<button
						type="button"
						class={styles.option}
						aria-pressed={props.chosen === option}
						onClick={() => {
							props.onSelect(props.section, option);
						}}
					>
						{option}
					</button>
				)}
			</For>
		</div>
	);
}

/**
 * Review-only picker for the phone layouts. It exists only with `?options` in the URL and
 * is decided in `onMount`, so prerender and normal visits render nothing.
 */
export function MobileOptions() {
	const [isActive, setIsActive] = createSignal(false);
	const [isOpen, setIsOpen] = createSignal(true);
	const [state, setState] = createSignal(initialState);
	function options() {
		return state().options;
	}
	function apply(event: OptionEvent) {
		const next = transition(state(), event);
		setState(next);
		writeRoot(next.options);
		return next.options;
	}
	function choose(section: string, option: string) {
		writeUrl(apply({ type: "select", section, option }));
		sectionElement(section)?.scrollIntoView({
			behavior: "instant",
			block: "start",
		});
	}
	onMount(() => {
		const search = window.location.search;
		if (!new URLSearchParams(search).has("options")) return;
		setIsActive(true);
		apply({ type: "load", search });
	});
	return (
		<Show when={isActive()}>
			<aside class={styles.panel} aria-label="Mobile layout options">
				<Show
					when={isOpen()}
					fallback={
						<button
							type="button"
							class={styles.toggle}
							onClick={() => setIsOpen(true)}
						>
							Options
						</button>
					}
				>
					<button
						type="button"
						class={styles.toggle}
						onClick={() => setIsOpen(false)}
					>
						Hide
					</button>
					<For
						each={Object.keys(choices) as (keyof typeof choices)[]}
					>
						{(section) => (
							<OptionGroup
								section={section}
								chosen={options()[section]}
								onSelect={choose}
							/>
						)}
					</For>
				</Show>
			</aside>
		</Show>
	);
}
