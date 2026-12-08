import { EditableText } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const editableTextDemo = defineDemo({
	title: "EditableText",
	render: (props) => (
		<EditableText
			label={props.label}
			value="Edit me"
			placeholder={props.placeholder}
			multiline={props.multiline}
			maxLength={props.maxLength}
			onCommit={() => {}}
		/>
	),
	controls: {
		label: { type: "text", default: "Title" },
		placeholder: { type: "text", default: "Type something" },
		multiline: { type: "boolean", default: false },
		maxLength: { type: "number", default: 20 },
	},
	presets: {
		Multiline: { multiline: true },
	},
});
