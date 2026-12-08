import { IconButton, type IconButtonProps, Menu } from "@j-os/design-system";
import { Show } from "solid-js";

import {
	defineDemo,
	disabling,
	emptyAsUndefined,
} from "../../../demo/types.ts";

export const iconButtonDemo = defineDemo({
	title: "IconButton",
	render: (props) => (
		<Show
			when={props.asMenuTrigger}
			fallback={
				<IconButton
					tooltipLabel={props.tooltipLabel}
					{...disabling(props.disabled, props.disabledReason)}
					isLoading={props.isLoading}
					badge={emptyAsUndefined(props.badge)}
					badgeLabel={emptyAsUndefined(props.badgeLabel)}
				>
					{props.icon}
				</IconButton>
			}
		>
			<Menu.Root>
				<Menu.Trigger
					asChild={(triggerProps) => (
						<IconButton
							tooltipLabel={props.tooltipLabel}
							{...disabling(props.disabled, props.disabledReason)}
							isLoading={props.isLoading}
							badge={emptyAsUndefined(props.badge)}
							badgeLabel={emptyAsUndefined(props.badgeLabel)}
							triggerProps={
								triggerProps() as IconButtonProps["triggerProps"]
							}
						>
							{props.icon}
						</IconButton>
					)}
				/>
				<Menu.Content>
					<Menu.Item value="edit">Edit</Menu.Item>
					<Menu.Item value="delete">Delete</Menu.Item>
				</Menu.Content>
			</Menu.Root>
		</Show>
	),
	controls: {
		icon: {
			type: "select",
			options: [
				"add",
				"check",
				"delete",
				"home",
				"star",
				"settings",
				"more_vert",
				"notifications",
			],
			default: "add",
		},
		tooltipLabel: { type: "text", default: "Add item" },
		disabled: { type: "boolean", default: false },
		disabledReason: { type: "text", default: "Not available right now" },
		isLoading: { type: "boolean", default: false },
		asMenuTrigger: { type: "boolean", default: false },
		badge: { type: "text", default: "" },
		badgeLabel: { type: "text", default: "" },
	},
	presets: {
		Delete: { icon: "delete", tooltipLabel: "Delete" },
		Loading: { isLoading: true },
		Disabled: { disabled: true, disabledReason: "Not available right now" },
		"With badge": {
			icon: "notifications",
			tooltipLabel: "Notifications",
			badge: "3",
			badgeLabel: "3 unread",
		},
		"Menu trigger": {
			icon: "more_vert",
			tooltipLabel: "More",
			asMenuTrigger: true,
		},
	},
});
