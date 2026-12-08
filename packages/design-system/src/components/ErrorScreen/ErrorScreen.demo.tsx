import { ErrorScreen } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const errorScreenDemo = defineDemo({
	title: "ErrorScreen",
	render: (props) => (
		<ErrorScreen
			message={props.message}
			onRetry={() => {
				// oxlint-disable-next-line eslint/no-console -- the demo shows the callback firing
				console.info("onRetry");
			}}
		/>
	),
	controls: {
		message: {
			type: "text",
			default:
				"This page didn't load. Check your connection and try again.",
		},
	},
	presets: {
		"Render error": { message: "Demo error: the component exploded." },
	},
});
