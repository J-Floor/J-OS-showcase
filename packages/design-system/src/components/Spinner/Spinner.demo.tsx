import { Spinner } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const spinnerDemo = defineDemo({
	title: "Spinner",
	render: (props) => <Spinner size={props.size} />,
	controls: {
		size: { type: "text", default: "2rem" },
	},
	presets: {
		Large: { size: "4rem" },
	},
});
