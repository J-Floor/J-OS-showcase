import { Icon, Menu } from "@j-os/design-system";
import { type JSX, Show } from "solid-js";

import { hasMusic, MUSIC_CONTROL, musicFace, toggleMusic } from "./player.ts";

/** The music's play and stop item for the folded top bar's menu. It acts on
 *  its own press, and renders nothing while no recording is on show. */
export function MusicMenuItem(): JSX.Element {
	return (
		<Show when={hasMusic()}>
			<Menu.Item
				value="music"
				onSelect={toggleMusic}
				{...{ [MUSIC_CONTROL]: "" }}
			>
				<Icon>{musicFace().glyph}</Icon>
				{musicFace().label}
			</Menu.Item>
		</Show>
	);
}
