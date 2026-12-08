import { Button, Icon } from "@j-os/design-system";
import { type ComponentProps, Show } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

function isPill(variant: string): boolean {
	return variant === "pill" || variant === "pill-light";
}

export const buttonDemo = defineDemo({
	title: "Button",
	render: (props) => (
		<Button
			variant={props.variant as ComponentProps<typeof Button>["variant"]}
			disabled={props.disabled}
			disabledReason={props.disabledReason}
			isLoading={props.isLoading}
			as={isPill(props.variant) ? "a" : undefined}
			href={
				isPill(props.variant)
					? "https://example.com/sign-up"
					: undefined
			}
		>
			{props.label}
			<Show when={props.showArrow}>
				<Icon>arrow_outward</Icon>
			</Show>
		</Button>
	),
	controls: {
		label: { type: "text", default: "Click me" },
		variant: {
			type: "select",
			options: ["primary", "secondary", "tertiary", "pill", "pill-light"],
			default: "primary",
		},
		disabled: { type: "boolean", default: false },
		disabledReason: { type: "text", default: "Not available right now" },
		isLoading: { type: "boolean", default: false },
		showArrow: { type: "boolean", default: false },
	},
	presets: {
		Secondary: { variant: "secondary" },
		Tertiary: { variant: "tertiary" },
		Pill: { variant: "pill", label: "Apply to join", showArrow: true },
		"Pill light": { variant: "pill-light", label: "Contact" },
		Loading: { isLoading: true },
		Disabled: { disabled: true, disabledReason: "Not available right now" },
	},
});
