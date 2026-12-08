import { Chip, Icon } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const chipDemo = defineDemo({
	title: "Chip",
	render: (props) => (
		<Chip>
			{props.label}
			<Icon>close</Icon>
		</Chip>
	),
	controls: {
		label: { type: "text", default: "Fintech" },
	},
	presets: {
		Healthcare: { label: "Healthcare" },
		SaaS: { label: "SaaS" },
	},
});
