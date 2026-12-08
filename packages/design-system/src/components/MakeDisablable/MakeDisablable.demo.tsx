import { MakeDisablable } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const makeDisablableDemo = defineDemo({
	title: "MakeDisablable",
	render: (props) => (
		<MakeDisablable
			disabled={props.disabled}
			disabledReason={props.withReason ? props.disabledReason : undefined}
			shamefullyOmitDisabledReason={!props.withReason}
		>
			<button type="button" disabled={props.disabled}>
				A plain control
			</button>
		</MakeDisablable>
	),
	controls: {
		disabled: { type: "boolean", default: true },
		withReason: { type: "boolean", default: true },
		disabledReason: { type: "text", default: "Sign in to change this." },
	},
	presets: {
		"Reason tooltip": { disabled: true, withReason: true },
		"Dim only": { disabled: true, withReason: false },
		Enabled: { disabled: false },
	},
});
