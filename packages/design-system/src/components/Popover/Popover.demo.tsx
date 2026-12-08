import { Button, Popover } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const popoverDemo = defineDemo({
	title: "Popover",
	render: (props) => (
		<Popover.Root>
			<Popover.ClickTrigger>
				<Button variant="secondary">{props.label}</Button>
			</Popover.ClickTrigger>
			<Popover.Content>
				<Popover.Title>{props.title}</Popover.Title>
				<Popover.Description>{props.description}</Popover.Description>
			</Popover.Content>
		</Popover.Root>
	),
	controls: {
		label: { type: "text", default: "Open popover" },
		title: { type: "text", default: "Popover title" },
		description: {
			type: "text",
			default: "Some descriptive content shown inside the popover.",
		},
	},
});
