import { JFloorProvider, useTheme } from "@j-os/design-system";
import { type Accessor, Show } from "solid-js";
import { render } from "solid-js/web";

import { MusicButton, zurichTheme, ZurichTheme } from "./index.ts";

type ThemeControl = ReturnType<typeof useTheme>;

/** Renders the theme in `host` as the app does. A test that loads its modules
 *  afresh imports this file with them: markup in the test file itself would
 *  run on another copy of Solid. */
export function renderTestApp(
	host: HTMLElement,
	options: {
		isMounted: Accessor<boolean>;
		onTheme: (theme: ThemeControl) => void;
	}
): () => void {
	function Page() {
		options.onTheme(useTheme());
		return (
			<main>
				<Show when={options.isMounted()}>
					<ZurichTheme />
				</Show>
				<MusicButton />
			</main>
		);
	}
	return render(
		() => (
			<JFloorProvider seasonal={zurichTheme()}>
				<Page />
			</JFloorProvider>
		),
		host
	);
}
