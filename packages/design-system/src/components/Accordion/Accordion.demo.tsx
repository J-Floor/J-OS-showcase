import { Accordion, Button } from "@j-os/design-system";
import { Show } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

// Mirrors EmboUI's Accordion fixture: a few framework entries with subtitles,
// plus a disabled item to exercise MakeDisablable's reason tooltip.
export const accordionDemo = defineDemo({
	title: "Accordion",
	render: (props) => (
		<Accordion.Root multiple={props.multiple}>
			<Accordion.Item value="solid">
				<Accordion.ItemTitle>
					Solid
					<Show when={props.showSubtitles}>
						<Accordion.ItemSubtitle>
							Ryan Carniato
						</Accordion.ItemSubtitle>
					</Show>
				</Accordion.ItemTitle>
				<Accordion.ItemContent>
					A declarative JavaScript library for building user
					interfaces with fine-grained reactivity.
				</Accordion.ItemContent>
			</Accordion.Item>
			<Accordion.Item value="react">
				<Accordion.ItemTitle>
					React
					<Accordion.ItemAction>
						<Button
							as="a"
							href="https://react.dev"
							variant="tertiary"
						>
							Open docs
						</Button>
					</Accordion.ItemAction>
					<Show when={props.showSubtitles}>
						<Accordion.ItemSubtitle>
							Meta (Facebook)
						</Accordion.ItemSubtitle>
					</Show>
				</Accordion.ItemTitle>
				<Accordion.ItemContent>
					A JavaScript library for building user interfaces with a
					component-based approach.
				</Accordion.ItemContent>
			</Accordion.Item>
			<Accordion.Item
				value="svelte"
				disabled
				disabledReason="Not in the demo set yet"
			>
				<Accordion.ItemTitle>
					Svelte (disabled)
					<Show when={props.showSubtitles}>
						<Accordion.ItemSubtitle>
							Rich Harris
						</Accordion.ItemSubtitle>
					</Show>
				</Accordion.ItemTitle>
				<Accordion.ItemContent>
					Cybernetically enhanced web apps.
				</Accordion.ItemContent>
			</Accordion.Item>
		</Accordion.Root>
	),
	controls: {
		multiple: { type: "boolean", default: false },
		showSubtitles: { type: "boolean", default: true },
	},
	presets: {
		"Allow multiple open": { multiple: true },
		"No subtitles": { showSubtitles: false },
	},
});
