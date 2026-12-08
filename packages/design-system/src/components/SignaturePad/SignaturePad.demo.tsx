import { SignaturePad } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const signaturePadDemo = defineDemo({
	title: "SignaturePad",
	render: () => (
		<SignaturePad
			label="Sign below"
			onChange={() => {
				/* demo: ignore */
			}}
		/>
	),
	controls: {},
	presets: {},
});
