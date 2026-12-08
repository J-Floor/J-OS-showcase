import { List } from "@j-os/design-system";
import { Show } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

export const listDemo = defineDemo({
	title: "List",
	render: (props) => (
		<List.Root>
			<List.Item onClick={props.clickable ? () => {} : undefined}>
				<Show when={props.showIcons}>
					<List.ItemLeftIcon>counter_1</List.ItemLeftIcon>
				</Show>
				<List.ItemTitle>Inbox</List.ItemTitle>
				<List.ItemDescription wrap={props.wrap}>
					3 new messages
				</List.ItemDescription>
			</List.Item>
			<List.Item onClick={props.clickable ? () => {} : undefined}>
				<Show when={props.showIcons}>
					<List.ItemLeftIcon>counter_2</List.ItemLeftIcon>
				</Show>
				<List.ItemTitle>Drafts</List.ItemTitle>
				<List.ItemDescription wrap={props.wrap}>
					1 saved draft
				</List.ItemDescription>
			</List.Item>
			<List.Item onClick={props.clickable ? () => {} : undefined}>
				<Show when={props.showIcons}>
					<List.ItemLeftIcon>counter_3</List.ItemLeftIcon>
				</Show>
				<List.ItemTitle>Archive</List.ItemTitle>
				<List.ItemDescription wrap={props.wrap}>
					All older items
				</List.ItemDescription>
			</List.Item>
		</List.Root>
	),
	controls: {
		showIcons: { type: "boolean", default: true },
		clickable: { type: "boolean", default: false },
		wrap: { type: "boolean", default: false },
	},
	presets: {
		"No icons": { showIcons: false },
		Clickable: { clickable: true },
	},
});
