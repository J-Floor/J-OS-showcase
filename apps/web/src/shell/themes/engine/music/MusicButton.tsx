import { IconButton } from "@j-os/design-system";
import { type JSX, Show } from "solid-js";

import { hasMusic, MUSIC_CONTROL, musicFace, toggleMusic } from "./player.ts";

/** The top bar's play and stop button for the music. Renders nothing while no
 *  recording is on show. */
export function MusicButton(): JSX.Element {
	return (
		<Show when={hasMusic()}>
			<IconButton
				tooltipLabel={musicFace().label}
				{...{ [MUSIC_CONTROL]: "" }}
				onClick={toggleMusic}
			>
				{musicFace().glyph}
			</IconButton>
		</Show>
	);
}
