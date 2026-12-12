import { ToggleChip } from "@j-os/design-system";
import { createSignal } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

export const toggleChipDemo = defineDemo({
	title: "ToggleChip",
	render: (props) => {
		// Starts on; a click turns it off and back, as a filter chip does.
		const [isPressed, setPressed] = createSignal(true);
		return (
			<ToggleChip isPressed={isPressed()} onPressedChange={setPressed}>
				{props.label}
			</ToggleChip>
		);
	},
	controls: {
		label: { type: "text", default: "Field edits (3)" },
	},
});
