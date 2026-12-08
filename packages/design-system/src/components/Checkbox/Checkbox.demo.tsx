import { Checkbox } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const checkboxDemo = defineDemo({
	title: "Checkbox",
	render: (props) => (
		<Checkbox
			checked={
				props.state === "indeterminate"
					? "indeterminate"
					: props.state === "checked"
			}
			disabled={props.disabled}
			disabledReason={props.disabledReason}
			invalid={props.invalid}
			required={props.required}
			readOnly={props.readOnly}
		>
			{props.label}
		</Checkbox>
	),
	controls: {
		label: { type: "text", default: "Accept terms" },
		state: {
			type: "select",
			options: ["unchecked", "checked", "indeterminate"],
			default: "checked",
		},
		disabled: { type: "boolean", default: false },
		disabledReason: { type: "text", default: "You must sign in first." },
		invalid: { type: "boolean", default: false },
		required: { type: "boolean", default: false },
		readOnly: { type: "boolean", default: false },
	},
	presets: {
		Indeterminate: { state: "indeterminate" },
		Disabled: { disabled: true },
		Invalid: { invalid: true },
	},
});
