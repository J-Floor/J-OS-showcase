import { Letterhead } from "@j-os/design-system";
import { Show } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

import styles from "./Letterhead.demo.module.scss";

export const letterheadDemo = defineDemo({
	title: "Letterhead",
	render: (props) => (
		<span style={{ "--demo-size": `${props.size}px` }}>
			<Letterhead.Root class={styles.root}>
				<Letterhead.Title>{props.title}</Letterhead.Title>
				<Show when={props.aside}>
					<Letterhead.Aside>{props.aside}</Letterhead.Aside>
				</Show>
			</Letterhead.Root>
		</span>
	),
	controls: {
		size: { type: "number", default: 64 },
		title: { type: "text", default: "Visitor pass" },
		aside: { type: "text", default: "24 December 2026" },
	},
	presets: {
		"No aside": { aside: "" },
		"Long title": {
			title: "Application to a members' floor with a very long name",
			size: 48,
		},
	},
});
