import {
	BRAND_SCREEN,
	type SeasonalTheme,
	type Theme,
	useTheme,
} from "@j-os/design-system";
import {
	type Accessor,
	type JSX,
	createEffect,
	createMemo,
	createSignal,
	on,
	onCleanup,
	onMount,
	For,
	Show,
} from "solid-js";
import { Dynamic } from "solid-js/web";

import { ICONS } from "../../shared/icons.ts";
import { wearSounds } from "../../shared/soundTokens.ts";
import { useWeather } from "../../shared/weather.ts";

import { createLook } from "./engine/createLook.ts";
import { StageCanvas } from "./engine/fall/StageCanvas.tsx";
import type { Conditions, Look, SchemeColour, Stage } from "./engine/look.ts";
import { playMusic } from "./engine/music/player.ts";
import { resolveLook } from "./engine/resolve.ts";
import { Trim } from "./engine/trim/Trim.tsx";
import { createZurichNow, zurichDay } from "./engine/zurichDay.ts";
import { eventOn } from "./looks/calendar.ts";
import { EVENT, WEATHER } from "./looks/registry.ts";
import styles from "./ZurichTheme.module.scss";

const ZURICH = "zurich";
const EVENT_ATTRIBUTE = "data-event";
const WEATHER_ATTRIBUTE = "data-weather";

/** What an event lets fall does not depend on the weather. */
const CALM: Conditions = { intensity: 1, wind: 8 };
/** A drizzle still shows, at half of what a downpour does. */
const LEAST_INTENSITY = 0.5;
const PIXELS_PER_KMH = 2.5;
const GUSTY = new Set(["wind", "thunderstorm"]);

const [icon, setIcon] = createSignal<string>(ICONS.zurichTheme);

/** The theme the app offers. Its icon is today's event's or the weather's. The
 *  edition never changes: a person who turns the theme off keeps it off. */
export function zurichTheme(): SeasonalTheme {
	return { name: ZURICH, label: "Zurich", icon: icon(), edition: ZURICH };
}

/** Sets `attribute` on the root while there is a value. */
function createRootAttribute(
	attribute: string,
	value: Accessor<string | undefined>
): void {
	createEffect(
		on(value, (current) => {
			if (current === undefined) return;
			document.documentElement.setAttribute(attribute, current);
			onCleanup(() => {
				document.documentElement.removeAttribute(attribute);
			});
		})
	);
}

/** Keeps the status bar's colour on the look while there is one. */
function createStatusBarColour(
	colour: Accessor<SchemeColour | undefined>,
	theme: Accessor<Theme>
): void {
	createEffect(
		on([colour, theme], ([current, scheme]) => {
			if (!current) return;
			const meta = document.createElement("meta");
			meta.name = "theme-color";
			meta.content = current[scheme];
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

/** Puts a slot on when it comes, and takes it off when it goes. */
function whileWorn<Slot>(
	slot: Accessor<Slot | undefined>,
	putOn: (slot: Slot) => () => void
): void {
	createEffect(
		on(createMemo(slot), (current) => {
			if (current !== undefined) onCleanup(putOn(current));
		})
	);
}

/** Puts on what a look does beside drawing: its sounds, its music, its own. */
function createWearLook(look: Accessor<Look>): void {
	whileWorn(() => look().sounds, wearSounds);
	whileWorn(() => look().music, playMusic);
	whileWorn(
		() => look().wear,
		(putOn) => putOn()
	);
}

/** The sky and the scene. They draw one picture when the stage is still, so
 *  they start over when that changes. */
function Drawings(props: { stage: Stage; look: Look }): JSX.Element {
	return (
		<For each={[props.stage.isStill() ? "still" : "moving"]}>
			{() => (
				<>
					<div class={styles.behind} aria-hidden="true">
						<Dynamic
							component={props.look.sky}
							stage={props.stage}
						/>
					</div>
					<div class={styles.front} aria-hidden="true">
						<Dynamic
							component={props.look.scene}
							stage={props.stage}
						/>
					</div>
				</>
			)}
		</For>
	);
}

/** Everything the theme draws and plays, while it is worn. */
function Worn(props: {
	shell: Accessor<HTMLElement | undefined>;
}): JSX.Element {
	const { theme } = useTheme();
	const now = createZurichNow();
	const weather = useWeather();
	const weatherName = createMemo(() => weather()?.look);
	const eventName = createMemo(() => eventOn(zurichDay(now())));
	const weatherLook = createLook(weatherName, WEATHER);
	const eventLook = createLook(eventName, EVENT);
	// Nothing of the weather shows while the event is on its way, so rain does
	// not start only to give way to the event's snow.
	const look = createMemo<Look>(() =>
		eventName() !== undefined && !eventLook()
			? {}
			: resolveLook(weatherLook(), eventLook())
	);
	const fall = createMemo(() => {
		const falling = look().fall;
		return typeof falling === "function" ? falling(now()) : falling;
	});
	function conditions(): Conditions {
		const reading = weather();
		if (!reading || eventLook()?.fall) return CALM;
		return {
			intensity:
				LEAST_INTENSITY + (1 - LEAST_INTENSITY) * reading.intensity,
			wind: CALM.wind + reading.wind * PIXELS_PER_KMH,
		};
	}

	createRootAttribute(EVENT_ATTRIBUTE, eventName);
	createRootAttribute(WEATHER_ATTRIBUTE, weatherName);
	createEffect(() => {
		const event = eventName();
		const sky = weatherName();
		if (event) setIcon(EVENT[event].icon);
		else setIcon(sky ? WEATHER[sky].icon : ICONS.zurichTheme);
	});
	onCleanup(() => setIcon(ICONS.zurichTheme));
	createStatusBarColour(() => {
		const event = eventName();
		if (event) return EVENT[event].statusBar;
		const sky = weatherName();
		return sky && WEATHER[sky].statusBar;
	}, theme);
	createWearLook(look);

	return (
		<>
			<Show when={props.shell()} keyed>
				{(root) => (
					<StageCanvas
						root={root}
						theme={theme}
						now={now}
						fall={fall}
						conditions={conditions}
					>
						{(stage) => <Drawings stage={stage} look={look()} />}
					</StageCanvas>
				)}
			</Show>
			<Show when={look().trim} keyed>
				{(trim) => (
					<Trim
						root={props.shell}
						trim={trim}
						isWindy={() => GUSTY.has(weatherName() ?? "")}
					/>
				)}
			</Show>
		</>
	);
}

/** The Zurich theme for the signed-in app: the weather outside, and today's
 *  event on top of it. The theme may show only while this is mounted, and it
 *  renders nothing to see unless the person wears it. Mount it once, inside
 *  the app's shell. */
export function ZurichTheme(): JSX.Element {
	const { preference, wearSeasonal } = useTheme();
	onCleanup(wearSeasonal());
	let anchor: HTMLDivElement | undefined;
	const shell = shellAround(() => anchor);
	return (
		<div
			class={styles.theme}
			ref={(element) => {
				anchor = element;
			}}
		>
			<Show when={preference() === "seasonal"}>
				<Worn shell={shell} />
			</Show>
		</div>
	);
}
