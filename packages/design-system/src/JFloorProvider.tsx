import { ignore, invariant } from "@j-os/result";
import {
	type Accessor,
	type JSX,
	type ParentProps,
	batch,
	createContext,
	createEffect,
	createMemo,
	createSignal,
	onCleanup,
	onMount,
	useContext,
} from "solid-js";

import styles from "./JFloorProvider.module.scss";
import "./styles/index.scss";
import {
	type OwnPreference,
	type SeasonalTheme,
	type Theme,
	type ThemePreference,
	nextThemePreference,
} from "./themePreference.ts";
import { trackActivation } from "./utils/activation.ts";
import { readStored, writeStored } from "./utils/storage.ts";

type ThemeContextValue = {
	/** The theme the page is drawn in. */
	theme: Accessor<Theme>;
	/** What the person chose; `system` follows the device. The seasonal theme
	 *  only while something wears it. */
	preference: Accessor<ThemePreference>;
	/** The seasonal theme on offer, while something wears it. */
	seasonal: Accessor<SeasonalTheme | undefined>;
	/** Where the next press goes from the seasonal theme. */
	afterSeasonal: Accessor<OwnPreference>;
	setPreference: (preference: ThemePreference) => void;
	/** Moves to the next preference, see `nextThemePreference`. */
	cycle: () => void;
	/** Lets the seasonal theme show until the returned function is called. A
	 *  part of the app that draws the theme calls this while it is mounted, so
	 *  other parts keep the person's own choice. */
	wearSeasonal: () => () => void;
};

const ThemeContext = createContext<ThemeContextValue>();

/** Read/change the theme preference. Works only inside a {@link JFloorProvider}. */
export function useTheme(): ThemeContextValue {
	const context = useContext(ThemeContext);
	invariant(context, "useTheme must be used within a <JFloorProvider>");
	return context;
}

const PREFERENCE_STORAGE_KEY = "jf-theme-preference";
const SEASONAL_OFF_STORAGE_KEY = "jf-seasonal-theme-off";
const SEASONAL = "data-seasonal-theme";

/** The person's own choice, stored under the preference key: Light or Dark,
 *  else System. */
function storedChoice(): OwnPreference {
	const value = readStored("local", PREFERENCE_STORAGE_KEY).unwrapOr(null);
	return value === "light" || value === "dark" ? value : "system";
}

/** Whether the person turned this edition off. Blocked storage reads as on. */
function isSeasonalOff(seasonal: SeasonalTheme): boolean {
	return (
		readStored("local", SEASONAL_OFF_STORAGE_KEY).unwrapOr(null) ===
		seasonal.edition
	);
}

/** A blocked or full store just does not persist. */
function store(key: string, value: string): void {
	ignore(writeStored("local", key, value));
}

/** The device's dark-mode query; none without `matchMedia`. */
function darkSchemeQuery(): MediaQueryList | undefined {
	// oxlint-disable-next-line no-unnecessary-condition -- defensive guard for SSR / environments without matchMedia
	return typeof window === "undefined" || !window.matchMedia
		? undefined
		: window.matchMedia("(prefers-color-scheme: dark)");
}

function schemeOf(query: MediaQueryList | undefined): Theme {
	return query?.matches ? "dark" : "light";
}

/** The preference and everything that moves it. A controlled provider ignores
 *  presses. */
function createPreference(
	offered: SeasonalTheme | undefined,
	liveOffer: () => SeasonalTheme | undefined,
	isControlled: () => boolean
) {
	// The seasonal theme is on by default. Only the edition the person turned
	// off is stored, so a new edition starts on again. Their own choice sits
	// under its own key and shows while the theme is off, gone or not worn.
	const [chosen, setChosen] = createSignal<OwnPreference>(storedChoice());
	const [isSeasonalOn, setSeasonalOn] = createSignal(
		offered !== undefined && !isSeasonalOff(offered)
	);
	const [wearers, setWearers] = createSignal(0);
	// The name and edition stay as they were at mount; the icon and label
	// follow the prop, so the glyph can change while the app is open.
	function wornOffer(): SeasonalTheme | undefined {
		if (wearers() === 0 || offered === undefined) return undefined;
		const live = liveOffer();
		return live
			? { ...offered, icon: live.icon, label: live.label }
			: offered;
	}
	const preference = createMemo<ThemePreference>(() =>
		isSeasonalOn() && wornOffer() ? "seasonal" : chosen()
	);
	// The first time the person leaves the seasonal theme, they get their own
	// choice back. After that a press moves on to System, so that every theme
	// stays reachable.
	const [hasLeftSeasonal, setHasLeftSeasonal] = createSignal(false);
	function afterSeasonal(): OwnPreference {
		return hasLeftSeasonal() ? "system" : chosen();
	}
	function choose(next: OwnPreference): void {
		setChosen(next);
		store(PREFERENCE_STORAGE_KEY, next);
	}
	// The choice held when the person last left the seasonal theme. Turning
	// the theme on again brings it back, so a round of presses changes nothing.
	let choiceBeforeLeaving: OwnPreference | undefined;
	function turnSeasonalOn(): void {
		setSeasonalOn(true);
		// Storage has no remove, so "no edition turned off" is an empty string.
		store(SEASONAL_OFF_STORAGE_KEY, "");
		if (choiceBeforeLeaving !== undefined) choose(choiceBeforeLeaving);
	}
	function turnSeasonalOff(seasonal: SeasonalTheme): void {
		choiceBeforeLeaving = chosen();
		setSeasonalOn(false);
		setHasLeftSeasonal(true);
		store(SEASONAL_OFF_STORAGE_KEY, seasonal.edition);
	}
	function setPreference(next: ThemePreference) {
		if (isControlled()) return;
		batch(() => {
			if (next === "seasonal") {
				if (offered) turnSeasonalOn();
				return;
			}
			if (preference() === "seasonal" && offered)
				turnSeasonalOff(offered);
			choose(next);
		});
	}
	function cycle() {
		setPreference(
			nextThemePreference(preference(), wornOffer(), afterSeasonal())
		);
	}
	function wearSeasonal(): () => void {
		setWearers((count) => count + 1);
		let isReleased = false;
		return () => {
			if (isReleased) return;
			isReleased = true;
			setWearers((count) => count - 1);
		};
	}

	return {
		preference,
		seasonal: wornOffer,
		afterSeasonal,
		setPreference,
		cycle,
		wearSeasonal,
	};
}

export type JFloorProviderProps = ParentProps & {
	theme?: Theme | undefined;
	/** Its name and edition are read once, at mount. Its icon and label are
	 *  reactive. */
	seasonal?: SeasonalTheme | undefined;
};

/**
 * Applies the theme to <html> (not a wrapper div) so portaled overlays —
 * Tooltip, Select dropdown, Popover, all rendered into document.body — inherit
 * the active `color-scheme` and resolve `light-dark()` correctly. A wrapper div
 * with `display:contents` cannot theme its portals. Its stylesheet
 * also self-hosts the design system's fonts so consumers don't have to.
 */
export function JFloorProvider(props: JFloorProviderProps): JSX.Element {
	// oxlint-disable-next-line solid-reactivity -- one offer per page load
	const offered = props.seasonal;
	const choice = createPreference(
		offered,
		() => props.seasonal,
		() => props.theme !== undefined
	);
	const { preference } = choice;
	// Without the `theme` prop the theme follows the preference, and the device
	// live under System and the seasonal theme. The prop wins when passed
	// (controlled mode, e.g. the playground).
	const query = darkSchemeQuery();
	const [systemTheme, setSystemTheme] = createSignal<Theme>(schemeOf(query));
	if (query) {
		function onChange() {
			setSystemTheme(schemeOf(query));
		}
		query.addEventListener("change", onChange);
		onCleanup(() => {
			query.removeEventListener("change", onChange);
		});
	}
	// Read here so the prop stays tracked.
	const theme = createMemo<Theme>(() => {
		if (props.theme) return props.theme;
		const chosen = preference();
		return chosen === "system" || chosen === "seasonal"
			? systemTheme()
			: chosen;
	});

	createEffect(() => {
		document.documentElement.setAttribute("data-theme", theme());
	});
	createEffect(() => {
		const isWorn = props.theme === undefined && preference() === "seasonal";
		if (isWorn && offered)
			document.documentElement.setAttribute(SEASONAL, offered.name);
		else document.documentElement.removeAttribute(SEASONAL);
	});

	onMount(() => {
		onCleanup(trackActivation());
	});

	onCleanup(() => {
		// Also runs when a server render (prerender) disposes, with no document.
		if (typeof document === "undefined") return;
		document.documentElement.removeAttribute("data-theme");
		document.documentElement.removeAttribute(SEASONAL);
	});

	return (
		<ThemeContext.Provider value={{ theme, ...choice }}>
			<div class={styles.passthrough}>{props.children}</div>
		</ThemeContext.Provider>
	);
}
