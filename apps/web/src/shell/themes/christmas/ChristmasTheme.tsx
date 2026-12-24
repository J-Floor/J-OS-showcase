import { BRAND_SCREEN, type Theme, useTheme } from "@j-os/design-system";
import {
	type Accessor,
	type JSX,
	createEffect,
	createSignal,
	on,
	onCleanup,
	onMount,
	Show,
} from "solid-js";

import { wearSounds } from "../../../shared/soundTokens.ts";
import type { SnowColours } from "../snowfall/drawSnow.ts";
import { GROUND_CAP, PAGE_LEDGES } from "../snowfall/pageLedges.ts";
import { Snowfall } from "../snowfall/Snowfall.tsx";

import { enterCarol, leaveCarol } from "./carol.ts";
import { armSanta, silenceSanta } from "./santa.ts";
import { CHRISTMAS_NAME } from "./season.ts";
import { CHRISTMAS_SOUNDS } from "./sounds.ts";
import { StringLights } from "./StringLights.tsx";
import { THEME_COLOUR } from "./themeColour.ts";
import "./palette.scss";

const SNOW_COLOURS: SnowColours = {
	light: { shade: "#fff", outline: "#86adbf" },
	dark: { shade: "#c9dde6" },
};
const CONDITIONS = { intensity: 1, wind: 8 };

/** Whether the person wears the Christmas theme right now. */
export function useChristmasWorn(): Accessor<boolean> {
	const { preference, seasonal } = useTheme();
	return () =>
		preference() === "seasonal" && seasonal()?.name === CHRISTMAS_NAME;
}

/** Keeps the status bar's colour on the theme while it is worn, and removes
 *  the colour when it goes off. */
function statusBarColour(isWorn: Accessor<boolean>, theme: Accessor<Theme>) {
	createEffect(
		on([isWorn, theme], ([wornNow, current]) => {
			if (!wornNow) return;
			const meta = document.createElement("meta");
			meta.name = "theme-color";
			meta.content = THEME_COLOUR[current];
			document.head.prepend(meta);
			onCleanup(() => {
				meta.remove();
			});
		})
	);
}

/** The element that holds the page `anchor` is in, once both are there. */
function shellAround(anchor: () => Element | undefined) {
	const [shell, setShell] = createSignal<HTMLElement>();
	onMount(() => {
		const found = anchor()?.closest<HTMLElement>(`[${BRAND_SCREEN}]`);
		setShell(found ?? undefined);
	});
	return shell;
}

/** The Christmas theme for the signed-in app: the snow, the string of lights,
 *  the carol and Santa. The seasonal theme may show only while this is
 *  mounted, and it renders nothing to see unless Christmas is worn. Mount it
 *  once, inside the app's shell. */
export function ChristmasTheme(): JSX.Element {
	const { theme, wearSeasonal } = useTheme();
	onCleanup(wearSeasonal());
	const isWorn = useChristmasWorn();
	let anchor: HTMLSpanElement | undefined;
	const shell = shellAround(() => anchor);
	statusBarColour(isWorn, theme);
	createEffect(
		on(isWorn, (wornNow) => {
			if (!wornNow) return;
			onCleanup(wearSounds(CHRISTMAS_SOUNDS));
			onCleanup(armSanta());
			enterCarol();
			onCleanup(leaveCarol);
			onCleanup(silenceSanta);
		})
	);
	return (
		<>
			<span
				hidden
				ref={(element) => {
					anchor = element;
				}}
			/>
			<Show when={isWorn()}>
				<Snowfall
					root={shell}
					ledges={PAGE_LEDGES}
					groundCap={GROUND_CAP}
					colours={SNOW_COLOURS}
					conditions={() => CONDITIONS}
				/>
				<StringLights root={shell} />
			</Show>
		</>
	);
}
