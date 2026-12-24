import { Icon, Menu } from "@j-os/design-system";
import { type JSX, Show } from "solid-js";

import { CAROL_CONTROL, carolFace, toggleCarol } from "./carol.ts";
import { useChristmasWorn } from "./ChristmasTheme.tsx";

/** The carol's play and stop item for the folded top bar's menu. It acts on
 *  its own press, and renders nothing unless Christmas is worn. */
export function CarolMenuItem(): JSX.Element {
	const isWorn = useChristmasWorn();
	return (
		<Show when={isWorn()}>
			<Menu.Item
				value="carol"
				onSelect={toggleCarol}
				{...{ [CAROL_CONTROL]: "" }}
			>
				<Icon>{carolFace().glyph}</Icon>
				{carolFace().label}
			</Menu.Item>
		</Show>
	);
}
