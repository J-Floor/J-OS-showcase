import { Accordion, Button } from "@j-os/design-system";
import { Show } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

/** The heading level the demo's titles take when `headings` is on. */
const HEADING_LEVEL = 3;

// Mirrors EmboUI's Accordion fixture: a few framework entries with subtitles,
// plus a disabled item to exercise MakeDisablable's reason tooltip.
export const accordionDemo = defineDemo({
	title: "Accordion",
	render: (props) => (
		<Accordion.Root multiple={props.multiple}>
			<Accordion.Item value="solid">
				<Accordion.ItemTitle
					heading={props.headings ? HEADING_LEVEL : undefined}
				>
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
				<Accordion.ItemTitle
					heading={props.headings ? HEADING_LEVEL : undefined}
				>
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
				<Accordion.ItemTitle
					heading={props.headings ? HEADING_LEVEL : undefined}
				>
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
			<Show when={props.headerOnly}>
				<Accordion.Item value="header-only">
					<Accordion.ItemTitle
						headerOnly
						heading={props.headings ? HEADING_LEVEL : undefined}
					>
						Header only
					</Accordion.ItemTitle>
				</Accordion.Item>
			</Show>
		</Accordion.Root>
	),
	controls: {
		multiple: { type: "boolean", default: false },
		showSubtitles: { type: "boolean", default: true },
		headerOnly: { type: "boolean", default: false },
		headings: { type: "boolean", default: false },
	},
	presets: {
		"Allow multiple open": { multiple: true },
		"No subtitles": { showSubtitles: false },
	},
});
