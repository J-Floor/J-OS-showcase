import { Select } from "@j-os/design-system";
import { For } from "solid-js";

import type { Doc } from "../../../convex/_generated/dataModel";

import styles from "./SuggestionSheet.module.scss";
import { kindLabel } from "./summary.ts";

export type SuggestionKind = Doc<"chatSuggestions">["kind"];

const KINDS: readonly SuggestionKind[] = ["event", "opinion", "congrats"];

function isSuggestionKind(value: string | undefined): value is SuggestionKind {
	return value === "event" || value === "opinion" || value === "congrats";
}

/** Inline kind switcher for pending chat suggestions; choosing a new kind saves immediately. */
export function SuggestionKindSelect(props: {
	kind: SuggestionKind;
	disabled: boolean;
	onChange: (kind: SuggestionKind) => void;
}) {
	return (
		<div class={styles.kindSwitcher}>
			<Select.Root
				label="Suggestion type"
				value={[props.kind]}
				disabled={props.disabled}
				disabledReason="Saving change"
				onValueChange={(details) => {
					const [chosen] = details.value;
					if (isSuggestionKind(chosen) && chosen !== props.kind) {
						props.onChange(chosen);
					}
				}}
			>
				<For each={KINDS}>
					{(kind) => (
						<Select.Option value={kind}>
							{kindLabel(kind)}
						</Select.Option>
					)}
				</For>
			</Select.Root>
		</div>
	);
}
