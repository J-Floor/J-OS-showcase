import { Button, FloatingToolbar, Icon } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const floatingToolbarDemo = defineDemo({
	title: "FloatingToolbar",
	render: () => (
		<FloatingToolbar>
			<Button variant="secondary">Export</Button>
			<Button>
				<Icon>add</Icon> New event
			</Button>
		</FloatingToolbar>
	),
	controls: {},
	presets: {},
});
