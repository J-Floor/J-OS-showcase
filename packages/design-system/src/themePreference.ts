import { ICONS } from "./icons.ts";

/** The theme the page is drawn in. */
export type Theme = "light" | "dark";

/** What a person chose: follow the device, pin a theme, or wear the seasonal
 *  theme the app offers, light or dark as the device is. */
export type ThemePreference = "system" | Theme | "seasonal";

/** A preference other than the seasonal theme. */
export type OwnPreference = Exclude<ThemePreference, "seasonal">;

/** A theme an app offers for a while. Its stylesheet belongs to the app and
 *  hangs off `:root[data-seasonal-theme="<name>"]`. */
export type SeasonalTheme = {
	/** The attribute's value. */
	name: string;
	/** Read out in the control's label: "Switch to <label> theme". */
	label: string;
	/** The control's glyph while the theme is on. */
	icon: string;
	/** Names one season's offer. A person who turns the theme off keeps that
	 *  edition off; a new edition is on again by default. */
	edition: string;
};

const NEXT: Record<OwnPreference, ThemePreference> = {
	system: "light",
	light: "dark",
	dark: "seasonal",
};

const ICON: Record<OwnPreference, string> = {
	system: ICONS.systemTheme,
	light: ICONS.lightMode,
	dark: ICONS.darkMode,
};

/** The preference a press of a theme control moves to: System, Light, Dark,
 *  the seasonal theme while there is one, then System again. From the seasonal
 *  theme it moves to `afterSeasonal`. */
export function nextThemePreference(
	preference: ThemePreference,
	seasonal: SeasonalTheme | undefined,
	afterSeasonal: OwnPreference
): ThemePreference {
	if (preference === "seasonal") return afterSeasonal;
	const next = NEXT[preference];
	return next === "seasonal" && !seasonal ? "system" : next;
}

/** The glyph a theme control shows for the current preference. */
export function themePreferenceIcon(
	preference: ThemePreference,
	seasonal: SeasonalTheme | undefined
): string {
	if (preference !== "seasonal") return ICON[preference];
	return seasonal?.icon ?? ICON.system;
}

/** What a press of a theme control does next, for its label. */
export function themeSwitchLabel(
	preference: ThemePreference,
	seasonal: SeasonalTheme | undefined,
	afterSeasonal: OwnPreference
): string {
	const next = nextThemePreference(preference, seasonal, afterSeasonal);
	const name = next === "seasonal" ? seasonal?.label : next;
	return `Switch to ${name} theme`;
}
