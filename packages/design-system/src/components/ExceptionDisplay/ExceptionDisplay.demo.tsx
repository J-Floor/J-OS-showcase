import { Button, ExceptionDisplay, type TStatus } from "@j-os/design-system";
import { Show } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

export const exceptionDisplayDemo = defineDemo({
	title: "ExceptionDisplay",
	render: (props) => (
		<ExceptionDisplay
			status={props.status as TStatus}
			icon={props.icon}
			title={props.title}
			description={props.description}
		>
			<Show when={props.showAction}>
				<Button>Try again</Button>
			</Show>
		</ExceptionDisplay>
	),
	controls: {
		status: {
			type: "select",
			options: ["success", "error", "warning", "info", "neutral"],
			default: "error",
		},
		icon: { type: "text", default: "error" },
		title: { type: "text", default: "Something went wrong" },
		description: {
			type: "text",
			default: "An unexpected error occurred. Please try again.",
		},
		showAction: { type: "boolean", default: true },
	},
	presets: {
		Warning: {
			status: "warning",
			icon: "warning",
			title: "Heads up",
			description: "This action cannot be undone.",
		},
		Info: {
			status: "info",
			icon: "info",
			title: "Good to know",
			description: "Changes sync automatically.",
			showAction: false,
		},
	},
});
