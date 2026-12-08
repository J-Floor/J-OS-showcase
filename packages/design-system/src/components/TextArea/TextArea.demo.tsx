import { TextArea } from "@j-os/design-system";
import { createSignal } from "solid-js";

import { trackedSave } from "../../../demo/trackedSave.ts";
import { defineDemo, FIELD_STATE_CONTROLS } from "../../../demo/types.ts";

function TextAreaDemo(props: {
	label: string;
	placeholder: string;
	helperText: string;
	errorText: string;
	invalid: boolean;
	required: boolean;
	disabled: boolean;
	readOnly: boolean;
	refuseSaves: boolean;
}) {
	const [saved, setSaved] = createSignal("");
	const [last, setLast] = createSignal("none yet");
	return (
		<TextArea
			label={props.label}
			placeholder={props.placeholder}
			helperText={`${props.helperText} Last commit: ${last()}`}
			errorText={props.errorText}
			invalid={props.invalid}
			required={props.required}
			disabled={props.disabled}
			disabledReason="Not editable right now"
			readOnly={props.readOnly}
			value={saved()}
			onCommit={trackedSave({
				refuseSaves: props.refuseSaves,
				onSent: setLast,
				onStored: setSaved,
			})}
		/>
	);
}

export const textAreaDemo = defineDemo({
	title: "TextArea",
	render: (props) => (
		<TextAreaDemo
			label={props.label}
			placeholder={props.placeholder}
			helperText={props.helperText}
			errorText={props.errorText}
			invalid={props.invalid}
			required={props.required}
			disabled={props.disabled}
			readOnly={props.readOnly}
			refuseSaves={props.refuseSaves}
		/>
	),
	controls: {
		label: { type: "text", default: "Notes" },
		placeholder: { type: "text", default: "Add a description…" },
		helperText: { type: "text", default: "Markdown is supported." },
		errorText: { type: "text", default: "This field is required." },
		refuseSaves: { type: "boolean", default: false },
		...FIELD_STATE_CONTROLS,
	},
	presets: {
		Error: { invalid: true },
		Disabled: { disabled: true },
		"Refused save": { refuseSaves: true },
	},
});
