import { Field } from "@ark-ui/solid/field";
import { MakeField } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const makeFieldDemo = defineDemo({
	title: "MakeField",
	render: (props) => (
		<MakeField
			label={props.label}
			labelHidden={props.labelHidden}
			helperText={props.helperText}
			errorText={props.errorText}
			invalid={props.invalid}
			required={props.required}
			readOnly={props.readOnly}
			disabled={props.disabled}
			disabledReason="Not editable right now"
		>
			<Field.Input placeholder="A bare control inside the field" />
		</MakeField>
	),
	controls: {
		label: { type: "text", default: "Name" },
		labelHidden: { type: "boolean", default: false },
		helperText: {
			type: "text",
			default: "Shown while the field is valid.",
		},
		errorText: { type: "text", default: "Shown while it is invalid." },
		invalid: { type: "boolean", default: false },
		required: { type: "boolean", default: false },
		readOnly: { type: "boolean", default: false },
		disabled: { type: "boolean", default: false },
	},
	presets: {
		"Hidden label": { labelHidden: true },
		Error: { invalid: true },
		Disabled: { disabled: true },
		"Read-only, required": { readOnly: true, required: true },
	},
});
