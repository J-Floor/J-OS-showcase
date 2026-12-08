import { TimePicker } from "@j-os/design-system";
import { createSignal } from "solid-js";

import { defineDemo, emptyAsUndefined } from "../../../demo/types.ts";

function TimePickerDemo(props: {
	label: string;
	disabled: boolean;
	required: boolean;
	minTime: string;
	maxTime: string;
	allowClearing: boolean;
}) {
	// The field shows what it last committed: a segment edit commits on blur
	// or Enter.
	const [value, setValue] = createSignal<string | null>(null);
	return (
		<TimePicker
			label={props.label}
			value={value()}
			onCommit={(next: string | null) => {
				setValue(next);
			}}
			allowClearing={props.allowClearing}
			disabled={props.disabled}
			shamefullyOmitDisabledReason
			required={props.required}
			minTime={emptyAsUndefined(props.minTime)}
			maxTime={emptyAsUndefined(props.maxTime)}
		/>
	);
}

export const timePickerDemo = defineDemo({
	title: "TimePicker",
	render: (props) => (
		<TimePickerDemo
			label={props.label}
			disabled={props.disabled}
			required={props.required}
			minTime={props.minTime}
			maxTime={props.maxTime}
			allowClearing={props.allowClearing}
		/>
	),
	controls: {
		label: { type: "text", default: "Start time" },
		disabled: { type: "boolean", default: false },
		required: { type: "boolean", default: false },
		allowClearing: { type: "boolean", default: false },
		minTime: { type: "text", default: "" },
		maxTime: { type: "text", default: "" },
	},
	presets: {
		Disabled: { disabled: true },
		Required: { required: true },
		"Business hours (09:00–18:00)": { minTime: "09:00", maxTime: "18:00" },
	},
});
