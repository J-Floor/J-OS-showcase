import { Button, Confetti } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const confettiDemo = defineDemo({
	title: "Confetti",
	render: (props) => (
		<Confetti>
			<Button>{props.label}</Button>
		</Confetti>
	),
	controls: {
		label: { type: "text", default: "Celebrate" },
	},
});
