import { defineDemo } from "../../../demo/types.ts";
import { Logo } from "../Logo/Logo.tsx";

import { BRAND_SCREEN, BrandReveal } from "./BrandReveal.tsx";

export const brandRevealDemo = defineDemo({
	title: "BrandReveal",
	render: (props) => (
		<BrandReveal
			ready={props.ready}
			splash={<Logo animated variant="logo" />}
		>
			<div {...{ [BRAND_SCREEN]: "" }}>{props.content}</div>
		</BrandReveal>
	),
	controls: {
		ready: { type: "boolean", default: false },
		content: { type: "text", default: "The page behind the splash" },
	},
});
