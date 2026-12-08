import { Input } from "@j-os/design-system";
import { createSignal } from "solid-js";

import { trackedSave } from "../../../demo/trackedSave.ts";
import {
	DEMO_DISABLED_REASON,
	defineDemo,
	disabling,
	emptyAsUndefined,
	FIELD_STATE_CONTROLS,
} from "../../../demo/types.ts";

/** Keeps the saved text and shows the last commit, so the playground shows
 *  when a commit fires: on blur or Enter, never on a keystroke. */
function CommitInput(props: {
	label: string;
	placeholder: string;
	helperText: string;
	errorText: string;
	leadingIconName: string;
	invalid: boolean;
	required: boolean;
	disabled: boolean;
	readOnly: boolean;
	refuseSaves: boolean;
}) {
	const [saved, setSaved] = createSignal("");
	const [last, setLast] = createSignal("none yet");
	return (
		<Input
			label={props.label}
			placeholder={props.placeholder}
			helperText={`${props.helperText} Last commit: ${last()}`}
			errorText={props.errorText}
			leadingIconName={emptyAsUndefined(props.leadingIconName)}
			invalid={props.invalid}
			required={props.required}
			{...disabling(props.disabled, DEMO_DISABLED_REASON)}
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

export const inputDemo = defineDemo({
	title: "Input",
	render: (props) => (
		<CommitInput
			label={props.label}
			placeholder={props.placeholder}
			helperText={props.helperText}
			errorText={props.errorText}
			leadingIconName={props.leadingIconName}
			invalid={props.invalid}
			required={props.required}
			disabled={props.disabled}
			readOnly={props.readOnly}
			refuseSaves={props.refuseSaves}
		/>
	),
	controls: {
		label: { type: "text", default: "Email" },
		placeholder: { type: "text", default: "you@example.com" },
		helperText: { type: "text", default: "We'll never share it." },
		errorText: { type: "text", default: "That email looks invalid." },
		leadingIconName: { type: "text", default: "mail" },
		refuseSaves: { type: "boolean", default: false },
		...FIELD_STATE_CONTROLS,
	},
	presets: {
		Error: { invalid: true },
		Required: { required: true },
		Disabled: { disabled: true },
		"Refused save": { refuseSaves: true },
	},
});
