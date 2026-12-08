import { Button, EmptyState, Icon } from "@j-os/design-system";
import { Show } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

export const emptyStateDemo = defineDemo({
	title: "EmptyState",
	render: (props) => (
		<EmptyState
			icon={props.icon}
			title={props.title}
			description={props.description}
		>
			<Show when={props.showAction}>
				<Button>
					<Icon>add</Icon>Create one
				</Button>
			</Show>
		</EmptyState>
	),
	controls: {
		icon: { type: "text", default: "inbox" },
		title: { type: "text", default: "Nothing here yet" },
		description: {
			type: "text",
			default: "Get started by creating your first item.",
		},
		showAction: { type: "boolean", default: true },
	},
	presets: {
		"No results": {
			icon: "search_off",
			title: "No results",
			description: "Try a different search.",
			showAction: false,
		},
	},
});
