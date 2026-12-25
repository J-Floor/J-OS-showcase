/** The looks of the Zurich theme, by weather and by event. Each look's
 *  drawings, audio and trim load only when it is worn: its folder is a dynamic
 *  import, so it is a chunk of its own. Icons and status bar colours
 *  are here, because the app shows them before anything is worn. */
import type { WeatherLook } from "../../../../convex/lib/weather/look.ts";
import { ICONS } from "../../../shared/icons.ts";
import type { Look, SchemeColour } from "../engine/look.ts";

import type { EventLook } from "./calendar.ts";
import "./palettes.scss";

/** A look as the app shows it: its icon, the status bar colour while it is
 *  worn, and the loader that brings in the look itself. */
type Entry = {
	icon: string;
	statusBar: SchemeColour;
	load: () => Promise<Look>;
};

export const WEATHER: Record<WeatherLook, Entry> = {
	sun: {
		icon: ICONS.zurichSun,
		statusBar: { light: "#fff6dc", dark: "#322c1d" },
		load: () => import("./sun/look.ts").then((module) => module.sun),
	},
	cloud: {
		icon: ICONS.zurichCloud,
		statusBar: { light: "#d3dde4", dark: "#282d31" },
		load: () => import("./cloud/look.ts").then((module) => module.cloud),
	},
	fog: {
		icon: ICONS.zurichFog,
		statusBar: { light: "#ced2d4", dark: "#303336" },
		load: () => import("./fog/look.ts").then((module) => module.fog),
	},
	rain: {
		icon: ICONS.zurichRain,
		statusBar: { light: "#d4e1ec", dark: "#1c2630" },
		load: () => import("./rain/look.tsx").then((module) => module.rain),
	},
	thunderstorm: {
		icon: ICONS.zurichThunderstorm,
		statusBar: { light: "#b5bdd4", dark: "#191d30" },
		load: () =>
			import("./thunderstorm/look.tsx").then(
				(module) => module.thunderstorm
			),
	},
	snow: {
		icon: ICONS.zurichSnow,
		statusBar: { light: "#cadfec", dark: "#1e2b34" },
		load: () => import("./snow/look.ts").then((module) => module.snow),
	},
	wind: {
		icon: ICONS.zurichWind,
		statusBar: { light: "#e9f2e7", dark: "#222b26" },
		load: () => import("./wind/look.ts").then((module) => module.wind),
	},
	heatwave: {
		icon: ICONS.zurichHeatwave,
		statusBar: { light: "#ffe2cc", dark: "#38241b" },
		load: () =>
			import("./heatwave/look.tsx").then((module) => module.heatwave),
	},
	night: {
		icon: ICONS.zurichNight,
		statusBar: { light: "#b9c1e3", dark: "#13162e" },
		load: () => import("./night/look.tsx").then((module) => module.night),
	},
};

export const EVENT: Record<EventLook, Entry> = {
	newYear: {
		icon: ICONS.zurichNewYear,
		statusBar: { light: "#f0e7d3", dark: "#191829" },
		load: () =>
			import("./newYear/look.ts").then((module) => module.newYear),
	},
	christmas: {
		icon: ICONS.zurichChristmas,
		statusBar: { light: "#cfe0e8", dark: "#0d2119" },
		load: () =>
			import("./christmas/look.ts").then((module) => module.christmas),
	},
	fasnacht: {
		icon: ICONS.zurichFasnacht,
		statusBar: { light: "#ffefce", dark: "#30203a" },
		load: () =>
			import("./fasnacht/look.ts").then((module) => module.fasnacht),
	},
	easter: {
		icon: ICONS.zurichEaster,
		statusBar: { light: "#f0f6df", dark: "#242f21" },
		load: () => import("./easter/look.ts").then((module) => module.easter),
	},
	anniversary: {
		icon: ICONS.zurichAnniversary,
		statusBar: { light: "#ffebe8", dark: "#2f1f23" },
		load: () =>
			import("./anniversary/look.ts").then(
				(module) => module.anniversary
			),
	},
	sechselaeuten: {
		icon: ICONS.zurichSechselaeuten,
		statusBar: { light: "#e2ecf9", dark: "#192537" },
		load: () =>
			import("./sechselaeuten/look.ts").then(
				(module) => module.sechselaeuten
			),
	},
	nationalDay: {
		icon: ICONS.zurichNationalDay,
		statusBar: { light: "#fceae8", dark: "#2f1a1b" },
		load: () =>
			import("./nationalDay/look.ts").then(
				(module) => module.nationalDay
			),
	},
	streetParade: {
		icon: ICONS.zurichStreetParade,
		statusBar: { light: "#f2e0ff", dark: "#1f1233" },
		load: () =>
			import("./streetParade/look.ts").then(
				(module) => module.streetParade
			),
	},
	knabenschiessen: {
		icon: ICONS.zurichKnabenschiessen,
		statusBar: { light: "#e8f2e5", dark: "#1c2b21" },
		load: () =>
			import("./knabenschiessen/look.ts").then(
				(module) => module.knabenschiessen
			),
	},
	halloween: {
		icon: ICONS.zurichHalloween,
		statusBar: { light: "#f7dec2", dark: "#22162a" },
		load: () =>
			import("./halloween/look.ts").then((module) => module.halloween),
	},
};
