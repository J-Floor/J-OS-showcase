import { LockIcon } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const lockIconDemo = defineDemo({
	title: "LockIcon",
	render: (props) => <LockIcon open={props.open} />,
	controls: {
		open: { type: "boolean", default: false },
	},
	presets: {
		Locked: { open: false },
		Unlocked: { open: true },
	},
});
