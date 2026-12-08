import { type JSX, Show } from "solid-js";

import { IconButton } from "../components/IconButton/IconButton.tsx";
import { ICONS } from "../icons.ts";

/** The clear button of a value field: shown while `isShown`, named `label`
 *  (default "Clear"). NumberInput, DatePicker and TimePicker share it. */
export function FieldClearButton(props: {
	label?: string | undefined;
	isShown: boolean;
	onClear: () => void;
	class?: string | undefined;
}): JSX.Element {
	return (
		<Show when={props.isShown}>
			<IconButton
				class={props.class}
				tooltipLabel={props.label ?? "Clear"}
				onClick={() => {
					props.onClear();
				}}
			>
				{ICONS.close}
			</IconButton>
		</Show>
	);
}
