import { EditableText } from "@j-os/design-system";
import { err } from "neverthrow";
import { createSignal } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

/** Keeps the saved text. A refused save reverts the field to it. */
function SavingEditableText(props: {
	label: string;
	placeholder: string;
	multiline: boolean;
	maxLength: number;
	required: boolean;
	refuseSaves: boolean;
}) {
	const [saved, setSaved] = createSignal("Edit me");
	return (
		<EditableText
			label={props.label}
			value={saved()}
			placeholder={props.placeholder}
			multiline={props.multiline}
			maxLength={props.maxLength}
			required={props.required}
			onCommit={(next: string | null) => {
				if (!props.refuseSaves) {
					setSaved(next ?? "");
				}
				return props.refuseSaves
					? err({ message: "Refused." })
					: undefined;
			}}
		/>
	);
}

export const editableTextDemo = defineDemo({
	title: "EditableText",
	render: (props) => (
		<SavingEditableText
			label={props.label}
			placeholder={props.placeholder}
			multiline={props.multiline}
			maxLength={props.maxLength}
			required={props.required}
			refuseSaves={props.refuseSaves}
		/>
	),
	controls: {
		label: { type: "text", default: "Title" },
		placeholder: { type: "text", default: "Type something" },
		multiline: { type: "boolean", default: false },
		maxLength: { type: "number", default: 20 },
		required: { type: "boolean", default: false },
		refuseSaves: { type: "boolean", default: false },
	},
	presets: {
		Multiline: { multiline: true },
		Required: { required: true },
		"Refused save": { refuseSaves: true },
	},
});
