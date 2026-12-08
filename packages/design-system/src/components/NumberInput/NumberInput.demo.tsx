import { NumberInput, type NumberInputProps } from "@j-os/design-system";
import { err } from "neverthrow";
import { createSignal } from "solid-js";

import {
	DEMO_DISABLED_REASON,
	defineDemo,
	disabling,
	emptyAsUndefined,
} from "../../../demo/types.ts";

/** Shows the last committed value, so the playground shows when a commit fires:
 *  on blur, Enter, a step or clear press, and not on each keystroke. */
function CommitTrackingInput(
	props: NumberInputProps & { refuseSaves?: boolean }
) {
	const [committed, setCommitted] = createSignal("none yet");
	return (
		<NumberInput
			{...props}
			helperText={`${props.helperText ?? ""} Last commit: ${committed()}`.trim()}
			onCommit={(value) => {
				setCommitted(value === null ? "empty" : String(value));
				return props.refuseSaves === true
					? err({ message: "Refused." })
					: undefined;
			}}
		/>
	);
}

export const numberInputDemo = defineDemo({
	title: "NumberInput",
	render: (props) => (
		<CommitTrackingInput
			label={props.label}
			placeholder={props.placeholder}
			helperText={props.helperText}
			errorText={props.errorText}
			leadingIconName={emptyAsUndefined(props.leadingIconName)}
			min={props.min}
			max={props.max}
			step={props.step}
			onlyAllowTyping={props.onlyAllowTyping}
			allowClearing={props.allowClearing}
			invalid={props.invalid}
			required={props.required}
			resetKey={props.resetKey}
			refuseSaves={props.refuseSaves}
			{...disabling(props.disabled, DEMO_DISABLED_REASON)}
		/>
	),
	controls: {
		label: { type: "text", default: "Quantity" },
		placeholder: { type: "text", default: "0" },
		helperText: { type: "text", default: "How many units?" },
		errorText: { type: "text", default: "Value out of range." },
		leadingIconName: { type: "text", default: "tag" },
		min: { type: "number", default: 0 },
		max: { type: "number", default: 100 },
		step: { type: "number", default: 1 },
		onlyAllowTyping: { type: "boolean", default: false },
		allowClearing: { type: "boolean", default: false },
		invalid: { type: "boolean", default: false },
		required: { type: "boolean", default: false },
		disabled: { type: "boolean", default: false },
		resetKey: { type: "text", default: "record-1" },
		refuseSaves: { type: "boolean", default: false },
	},
	presets: {
		"Typing only": { onlyAllowTyping: true },
		Clearable: { allowClearing: true },
		Error: { invalid: true },
		Disabled: { disabled: true },
		"Refused save": { refuseSaves: true },
	},
});
