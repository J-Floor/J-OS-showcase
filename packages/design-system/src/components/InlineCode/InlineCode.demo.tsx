import { InlineCode } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const inlineCodeDemo = defineDemo({
	title: "InlineCode",
	render: () => (
		<p>
			Run <InlineCode>bun run lint</InlineCode> before you push.
		</p>
	),
	controls: {},
	presets: {},
});
