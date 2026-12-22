import { type Accessor, type JSX, Show } from "solid-js";

import { SheetSection } from "../entity/SheetSection.tsx";

import { SlidePreview } from "./SlidePreview.tsx";
import styles from "./SuggestionSheet.module.scss";

/** The review sheet's slide section: what the approval puts on the TV. A preview of it, or the line that says why there is none; a warning; and the until line. `children` come first, for a switch that controls the slide. */
export function SlideSection(props: {
	srcdoc: Accessor<string | undefined>;
	placeholder?: Accessor<string | undefined>;
	warning?: Accessor<string | undefined>;
	untilLine?: Accessor<string | undefined>;
	children?: JSX.Element;
}) {
	return (
		<SheetSection value="slide" title="Slide">
			{props.children}
			<Show
				when={props.srcdoc()}
				fallback={
					<Show when={props.placeholder?.()}>
						{(text) => <p class={styles.hint}>{text()}</p>}
					</Show>
				}
			>
				{(html) => <SlidePreview srcdoc={html()} />}
			</Show>
			<Show when={props.warning?.()}>
				{(text) => <p class={styles.warn}>{text()}</p>}
			</Show>
			<Show when={props.untilLine?.()}>
				{(text) => <p class={styles.until}>{text()}</p>}
			</Show>
		</SheetSection>
	);
}
