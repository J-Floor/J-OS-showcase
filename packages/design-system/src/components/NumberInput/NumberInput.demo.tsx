import { NumberInput } from "@j-os/design-system";

import {
	DEMO_DISABLED_REASON,
	defineDemo,
	disabling,
	emptyAsUndefined,
} from "../../../demo/types.ts";

export const numberInputDemo = defineDemo({
	title: "NumberInput",
	render: (props) => (
		<NumberInput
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
	},
	presets: {
		"Typing only": { onlyAllowTyping: true },
		Clearable: { allowClearing: true },
		Error: { invalid: true },
		Disabled: { disabled: true },
	},
});
