import { ProgressBar } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const progressBarDemo = defineDemo({
	title: "ProgressBar",
	render: (props) => (
		<ProgressBar value={props.value} max={props.max} label="Progress" />
	),
	controls: {
		value: { type: "number", default: 3 },
		max: { type: "number", default: 8 },
	},
	presets: {
		Done: { value: 8, max: 8 },
		"Nothing to do": { value: 0, max: 0 },
	},
});
