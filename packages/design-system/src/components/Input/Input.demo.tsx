import { Input } from "@j-os/design-system";

import {
	DEMO_DISABLED_REASON,
	defineDemo,
	disabling,
	emptyAsUndefined,
	FIELD_STATE_CONTROLS,
} from "../../../demo/types.ts";

export const inputDemo = defineDemo({
	title: "Input",
	render: (props) => (
		<Input
			label={props.label}
			placeholder={props.placeholder}
			helperText={props.helperText}
			errorText={props.errorText}
			leadingIconName={emptyAsUndefined(props.leadingIconName)}
			invalid={props.invalid}
			required={props.required}
			{...disabling(props.disabled, DEMO_DISABLED_REASON)}
			readOnly={props.readOnly}
		/>
	),
	controls: {
		label: { type: "text", default: "Email" },
		placeholder: { type: "text", default: "you@example.com" },
		helperText: { type: "text", default: "We'll never share it." },
		errorText: { type: "text", default: "That email looks invalid." },
		leadingIconName: { type: "text", default: "mail" },
		...FIELD_STATE_CONTROLS,
	},
	presets: {
		Error: { invalid: true },
		Required: { required: true },
		Disabled: { disabled: true },
	},
});
