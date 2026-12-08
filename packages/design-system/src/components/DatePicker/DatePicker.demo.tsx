import { DatePicker } from "@j-os/design-system";
import { createSignal } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

function DatePickerDemo(props: {
	label: string;
	locale: string;
	helperText: string;
	errorText: string;
	invalid: boolean;
	required: boolean;
	disabled: boolean;
	readOnly: boolean;
	allowClearing: boolean;
}) {
	// The field shows what it last committed: a segment edit commits on blur
	// or Enter, a calendar pick at once.
	const [value, setValue] = createSignal<string | null>(null);
	return (
		<DatePicker
			label={props.label}
			locale={props.locale}
			helperText={props.helperText}
			errorText={props.errorText}
			invalid={props.invalid}
			required={props.required}
			value={value()}
			onCommit={(next: string | null) => {
				setValue(next);
			}}
			allowClearing={props.allowClearing}
			disabled={props.disabled}
			disabledReason="Not editable right now"
			readOnly={props.readOnly}
		/>
	);
}

export const datePickerDemo = defineDemo({
	title: "DatePicker",
	render: (props) => (
		<DatePickerDemo
			label={props.label}
			locale={props.locale}
			helperText={props.helperText}
			errorText={props.errorText}
			invalid={props.invalid}
			required={props.required}
			disabled={props.disabled}
			readOnly={props.readOnly}
			allowClearing={props.allowClearing}
		/>
	),
	controls: {
		label: { type: "text", default: "Due date" },
		locale: {
			type: "select",
			options: ["en-GB", "en-US"],
			default: "en-GB",
		},
		helperText: { type: "text", default: "The day it is due." },
		errorText: { type: "text", default: "Pick a date." },
		invalid: { type: "boolean", default: false },
		required: { type: "boolean", default: false },
		disabled: { type: "boolean", default: false },
		readOnly: { type: "boolean", default: false },
		allowClearing: { type: "boolean", default: false },
	},
	presets: {
		Error: { invalid: true },
		Disabled: { disabled: true },
		"US format": { locale: "en-US" },
		Required: { required: true },
	},
});
