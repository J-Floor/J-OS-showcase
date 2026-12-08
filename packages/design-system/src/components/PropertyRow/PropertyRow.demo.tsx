import { Input, PropertyRow } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const propertyRowDemo = defineDemo({
	title: "PropertyRow",
	render: (props) => (
		<PropertyRow icon={props.icon} label={props.label}>
			<Input
				label={props.label}
				labelHidden
				placeholder={props.placeholder}
			/>
		</PropertyRow>
	),
	controls: {
		icon: { type: "text", default: "label" },
		label: { type: "text", default: "Category" },
		placeholder: { type: "text", default: "Empty" },
	},
	presets: {
		"Due date": { icon: "calendar_month", label: "Due date" },
		Status: { icon: "flag", label: "Status" },
	},
});
