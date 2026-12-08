import { Button, Card } from "@j-os/design-system";
import { Show } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

export const cardDemo = defineDemo({
	title: "Card",
	render: (props) => (
		<Card.Root>
			<Card.Header>
				<Card.Title>{props.title}</Card.Title>
				<Show when={props.description}>
					<Card.Description>{props.description}</Card.Description>
				</Show>
				<Show when={props.action}>
					<Card.Action>
						<Button variant="tertiary">Edit</Button>
					</Card.Action>
				</Show>
			</Card.Header>
			<Card.Body>{props.body}</Card.Body>
			<Show when={props.footer}>
				<Card.Footer>
					<Button variant="secondary">View all</Button>
				</Card.Footer>
			</Show>
		</Card.Root>
	),
	controls: {
		title: { type: "text", default: "Opening hours" },
		description: { type: "text", default: "Weekdays" },
		body: { type: "text", default: "9:00 to 18:00" },
		action: { type: "boolean", default: true },
		footer: { type: "boolean", default: false },
	},
	presets: {
		"Title only": { description: "", action: false, footer: false },
		Full: { action: true, footer: true },
	},
});
