import { Button, Icon, Menu } from "@j-os/design-system";
import { Show } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

export const menuDemo = defineDemo({
	title: "Menu",
	render: (props) => (
		<Menu.Root>
			<Menu.Trigger
				asChild={(triggerProps) => (
					<Button triggerProps={triggerProps()} variant="secondary">
						Actions<Icon>expand_more</Icon>
					</Button>
				)}
			/>
			<Menu.Content>
				<Menu.ItemGroup>
					<Show when={props.withGroupLabel}>
						<Menu.ItemGroupLabel>Manage</Menu.ItemGroupLabel>
					</Show>
					<Menu.Item value="edit">
						<Icon>edit</Icon>Edit
					</Menu.Item>
					<Menu.Item value="duplicate">
						<Icon>content_copy</Icon>Duplicate
					</Menu.Item>
				</Menu.ItemGroup>
				<Menu.Separator />
				<Menu.Item value="delete">
					<Icon>delete</Icon>Delete
				</Menu.Item>
			</Menu.Content>
		</Menu.Root>
	),
	controls: {
		withGroupLabel: { type: "boolean", default: true },
	},
});
