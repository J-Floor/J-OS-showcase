import { Button, Icon, PermissionDenied } from "@j-os/design-system";
import { Show } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

export const permissionDeniedDemo = defineDemo({
	title: "PermissionDenied",
	render: (props) => (
		<PermissionDenied title={props.title} description={props.description}>
			<Show when={props.showAction}>
				<Button>
					<Icon>login</Icon>Sign in
				</Button>
			</Show>
		</PermissionDenied>
	),
	controls: {
		title: { type: "text", default: "You don't have access" },
		description: {
			type: "text",
			default: "You don't have permission to view this.",
		},
		showAction: { type: "boolean", default: true },
	},
	presets: {
		"No access yet": {
			title: "No access yet",
			description: "Sign in to continue.",
		},
	},
});
