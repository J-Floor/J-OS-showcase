import { IconButton } from "@j-os/design-system";
import { type JSX, Show } from "solid-js";

import { CAROL_CONTROL, carolFace, toggleCarol } from "./carol.ts";
import { useChristmasWorn } from "./ChristmasTheme.tsx";

/** The top bar's play and stop button for the carol. Renders nothing unless
 *  Christmas is worn. */
export function CarolButton(): JSX.Element {
	const isWorn = useChristmasWorn();
	return (
		<Show when={isWorn()}>
			<IconButton
				tooltipLabel={carolFace().label}
				{...{ [CAROL_CONTROL]: "" }}
				onClick={toggleCarol}
			>
				{carolFace().glyph}
			</IconButton>
		</Show>
	);
}
