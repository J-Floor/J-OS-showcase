import { render, screen } from "@solidjs/testing-library";
import { createSignal, onCleanup } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { JFloorProvider, useTheme } from "./JFloorProvider.tsx";
import { blockStorage } from "./test/blockedStorage.ts";
import type { SeasonalTheme, ThemePreference } from "./themePreference.ts";

const PREFERENCE_KEY = "jf-theme-preference";
const SEASONAL_OFF_KEY = "jf-seasonal-theme-off";
const SEASONAL_ATTRIBUTE = "data-seasonal-theme";
const HARVEST: SeasonalTheme = {
	name: "harvest",
	label: "Harvest",
	icon: "star",
	edition: "harvest-2030",
};

function ThemeProbe() {
	const { theme, preference, cycle } = useTheme();
	return (
		<button type="button" onClick={cycle}>
			{preference()}/{theme()}
		</button>
	);
}

/** Wears the seasonal theme for as long as it is mounted. */
function Wearer() {
	onCleanup(useTheme().wearSeasonal());
	return null;
}

function renderProbe(theme?: "light" | "dark") {
	return render(() => (
		<JFloorProvider theme={theme}>
			<ThemeProbe />
		</JFloorProvider>
	));
}

function renderOffered(
	seasonal: SeasonalTheme | undefined,
	theme?: "light" | "dark"
) {
	return render(() => (
		<JFloorProvider seasonal={seasonal} theme={theme}>
			<Wearer />
			<ThemeProbe />
		</JFloorProvider>
	));
}

function probe(): HTMLElement {
	return screen.getByRole("button");
}

/** A theme on offer that nothing wears until `wear` is called. */
function renderUnworn(): () => () => void {
	let wear: (() => () => void) | undefined;
	function Grab() {
		wear = useTheme().wearSeasonal;
		return null;
	}
	render(() => (
		<JFloorProvider seasonal={HARVEST}>
			<Grab />
			<ThemeProbe />
		</JFloorProvider>
	));
	return () => wear!();
}

/** A `prefers-color-scheme: dark` query whose changes the test fires. */
function fakeColorScheme(isDark: boolean) {
	const listeners = new Set<() => void>();
	const query = {
		matches: isDark,
		addEventListener: vi.fn((_type: string, listener: () => void) =>
			listeners.add(listener)
		),
		removeEventListener: vi.fn((_type: string, listener: () => void) =>
			listeners.delete(listener)
		),
	};
	vi.stubGlobal("matchMedia", () => query);
	return {
		query,
		setDark(isNowDark: boolean) {
			query.matches = isNowDark;
			for (const listener of listeners) listener();
		},
	};
}

describe("JFloorProvider theme preference", () => {
	beforeEach(() => {
		localStorage.clear();
	});
	afterEach(() => {
		document.documentElement.removeAttribute("data-theme");
		vi.unstubAllGlobals();
	});

	it("defaults to System, resolved from the device", () => {
		fakeColorScheme(true);
		renderProbe();
		expect(probe()).toHaveTextContent("system/dark");
		expect(document.documentElement).toHaveAttribute("data-theme", "dark");
	});

	it("follows the device live under System", () => {
		const scheme = fakeColorScheme(false);
		renderProbe();
		expect(probe()).toHaveTextContent("system/light");
		scheme.setDark(true);
		expect(probe()).toHaveTextContent("system/dark");
		expect(document.documentElement).toHaveAttribute("data-theme", "dark");
	});

	it("keeps an explicit choice when the device changes", () => {
		const scheme = fakeColorScheme(false);
		localStorage.setItem(PREFERENCE_KEY, "light");
		renderProbe();
		scheme.setDark(true);
		expect(probe()).toHaveTextContent("light/light");
	});

	it("stops listening to the device on unmount", () => {
		const scheme = fakeColorScheme(false);
		const { unmount } = renderProbe();
		const listener = scheme.query.addEventListener.mock.calls[0]?.[1];
		expect(listener).toBeTypeOf("function");
		unmount();
		expect(scheme.query.removeEventListener).toHaveBeenCalledWith(
			"change",
			listener
		);
	});

	it("cycles System, Light, Dark, then System again", () => {
		fakeColorScheme(true);
		renderProbe();
		const seen = [probe().textContent];
		for (let press = 0; press < 3; press++) {
			probe().click();
			seen.push(probe().textContent);
		}
		expect(seen).toEqual([
			"system/dark",
			"light/light",
			"dark/dark",
			"system/dark",
		]);
	});

	it("stores the preference as its raw name under its own key", () => {
		renderProbe();
		probe().click();
		expect(localStorage.getItem(PREFERENCE_KEY)).toBe("light");
		probe().click();
		probe().click();
		expect(localStorage.getItem(PREFERENCE_KEY)).toBe("system");
	});

	it("starts from the stored preference", () => {
		localStorage.setItem(PREFERENCE_KEY, "dark");
		renderProbe();
		expect(probe()).toHaveTextContent("dark/dark");
	});

	it("ignores a theme stored under the old key", () => {
		fakeColorScheme(false);
		localStorage.setItem("jf-theme", "dark");
		renderProbe();
		expect(probe()).toHaveTextContent("system/light");
	});

	it("lets a controlled theme prop win", () => {
		fakeColorScheme(false);
		localStorage.setItem(PREFERENCE_KEY, "light");
		renderProbe("dark");
		expect(document.documentElement).toHaveAttribute("data-theme", "dark");
		probe().click();
		expect(document.documentElement).toHaveAttribute("data-theme", "dark");
	});

	it("renders and cycles where reading localStorage throws", () => {
		const restore = blockStorage();
		try {
			renderProbe();
			expect(probe()).toHaveTextContent("system/light");
			probe().click();
			expect(probe()).toHaveTextContent("light/light");
			expect(document.documentElement).toHaveAttribute(
				"data-theme",
				"light"
			);
		} finally {
			restore();
		}
	});

	it("is on by default, with nothing stored", () => {
		fakeColorScheme(false);
		renderOffered(HARVEST);
		expect(probe()).toHaveTextContent("seasonal/light");
		expect(document.documentElement).toHaveAttribute(
			SEASONAL_ATTRIBUTE,
			"harvest"
		);
	});

	it("is on by default over a stored dark", () => {
		fakeColorScheme(true);
		localStorage.setItem(PREFERENCE_KEY, "dark");
		renderOffered(HARVEST);
		expect(probe()).toHaveTextContent("seasonal/dark");
	});

	it("cycles seasonal, System, Light, Dark, then seasonal again", () => {
		fakeColorScheme(true);
		renderOffered(HARVEST);
		const seen = [probe().textContent];
		for (let press = 0; press < 4; press++) {
			probe().click();
			seen.push(probe().textContent);
		}
		expect(seen).toEqual([
			"seasonal/dark",
			"system/dark",
			"light/light",
			"dark/dark",
			"seasonal/dark",
		]);
	});

	it("sets the seasonal attribute on html only while the theme is worn", () => {
		fakeColorScheme(false);
		renderOffered(HARVEST);
		expect(document.documentElement).toHaveAttribute(
			SEASONAL_ATTRIBUTE,
			"harvest"
		);
		probe().click();
		expect(document.documentElement).not.toHaveAttribute(
			SEASONAL_ATTRIBUTE
		);
	});

	it("removes the seasonal attribute on unmount", () => {
		fakeColorScheme(false);
		const { unmount } = renderOffered(HARVEST);
		expect(document.documentElement).toHaveAttribute(
			SEASONAL_ATTRIBUTE,
			"harvest"
		);
		unmount();
		expect(document.documentElement).not.toHaveAttribute(
			SEASONAL_ATTRIBUTE
		);
	});

	it("starts a new mount from the stored preference after a press away", () => {
		fakeColorScheme(false);
		const { unmount } = renderOffered(HARVEST);
		probe().click();
		expect(localStorage.getItem(SEASONAL_OFF_KEY)).toBe("harvest-2030");
		expect(localStorage.getItem(PREFERENCE_KEY)).toBe("system");
		unmount();
		renderOffered(HARVEST);
		expect(probe()).toHaveTextContent("system/light");
	});

	it("is on again for another edition", () => {
		fakeColorScheme(false);
		localStorage.setItem(SEASONAL_OFF_KEY, "harvest-2030");
		localStorage.setItem(PREFERENCE_KEY, "light");
		renderOffered({ ...HARVEST, edition: "harvest-2031" });
		expect(probe()).toHaveTextContent("seasonal/light");
	});

	it("stays on after the person chooses it again", () => {
		fakeColorScheme(false);
		localStorage.setItem(SEASONAL_OFF_KEY, "harvest-2030");
		localStorage.setItem(PREFERENCE_KEY, "system");
		const { unmount } = renderOffered(HARVEST);
		expect(probe()).toHaveTextContent("system/light");
		probe().click();
		probe().click();
		probe().click();
		expect(probe()).toHaveTextContent("seasonal/light");
		expect(localStorage.getItem(SEASONAL_OFF_KEY)).toBe("");
		unmount();
		renderOffered(HARVEST);
		expect(probe()).toHaveTextContent("seasonal/light");
	});

	it("keeps a stored Dark as Dark with no theme on offer, after the theme was worn", () => {
		fakeColorScheme(false);
		localStorage.setItem(SEASONAL_OFF_KEY, "harvest-2030");
		localStorage.setItem(PREFERENCE_KEY, "dark");
		const { unmount } = renderOffered(HARVEST);
		expect(probe()).toHaveTextContent("dark/dark");
		probe().click();
		expect(probe()).toHaveTextContent("seasonal/light");
		unmount();
		renderOffered(undefined);
		expect(probe()).toHaveTextContent("dark/dark");
	});

	it("restores the choice made before the seasonal theme after a full round", () => {
		fakeColorScheme(false);
		localStorage.setItem(PREFERENCE_KEY, "light");
		const { unmount } = renderOffered(HARVEST);
		for (let press = 0; press < 3; press++) probe().click();
		expect(probe()).toHaveTextContent("seasonal/light");
		expect(localStorage.getItem(PREFERENCE_KEY)).toBe("light");
		unmount();
		renderOffered(undefined);
		expect(probe()).toHaveTextContent("light/light");
	});

	it("restores System after a full round when nothing was stored", () => {
		fakeColorScheme(false);
		const { unmount } = renderOffered(HARVEST);
		for (let press = 0; press < 4; press++) probe().click();
		expect(localStorage.getItem(PREFERENCE_KEY)).toBe("system");
		unmount();
		renderOffered(undefined);
		expect(probe()).toHaveTextContent("system/light");
	});

	it("does nothing on setPreference(seasonal) when no theme is on offer", () => {
		fakeColorScheme(false);
		localStorage.setItem(PREFERENCE_KEY, "light");
		let setPreference: ((next: ThemePreference) => void) | undefined;
		function Setter() {
			const context = useTheme();
			setPreference = context.setPreference;
			return <span>{context.preference()}</span>;
		}
		render(() => (
			<JFloorProvider>
				<Setter />
			</JFloorProvider>
		));
		setPreference?.("seasonal");
		expect(screen.getByText("light")).toBeInTheDocument();
		expect(localStorage.getItem(PREFERENCE_KEY)).toBe("light");
		expect(localStorage.getItem(SEASONAL_OFF_KEY)).toBeNull();
		expect(document.documentElement).not.toHaveAttribute(
			SEASONAL_ATTRIBUTE
		);
	});

	it("follows the device live while the seasonal theme is worn", () => {
		const scheme = fakeColorScheme(false);
		renderOffered(HARVEST);
		expect(probe()).toHaveTextContent("seasonal/light");
		scheme.setDark(true);
		expect(probe()).toHaveTextContent("seasonal/dark");
		expect(document.documentElement).toHaveAttribute("data-theme", "dark");
	});

	it("never sets the seasonal attribute when the theme prop is controlled", () => {
		fakeColorScheme(false);
		renderOffered(HARVEST, "dark");
		expect(document.documentElement).not.toHaveAttribute(
			SEASONAL_ATTRIBUTE
		);
	});

	it("is on and cycles where storage is blocked", () => {
		fakeColorScheme(false);
		const restore = blockStorage();
		try {
			renderOffered(HARVEST);
			expect(probe()).toHaveTextContent("seasonal/light");
			expect(document.documentElement).toHaveAttribute(
				SEASONAL_ATTRIBUTE,
				"harvest"
			);
			probe().click();
			expect(probe()).toHaveTextContent("system/light");
		} finally {
			restore();
		}
	});

	it("shows the person's own choice while nothing wears the theme", () => {
		fakeColorScheme(false);
		localStorage.setItem(PREFERENCE_KEY, "dark");
		const wear = renderUnworn();
		expect(probe()).toHaveTextContent("dark/dark");
		expect(document.documentElement).not.toHaveAttribute(
			SEASONAL_ATTRIBUTE
		);
		const release = wear();
		expect(probe()).toHaveTextContent("seasonal/light");
		expect(document.documentElement).toHaveAttribute(
			SEASONAL_ATTRIBUTE,
			"harvest"
		);
		release();
		expect(probe()).toHaveTextContent("dark/dark");
		expect(document.documentElement).not.toHaveAttribute(
			SEASONAL_ATTRIBUTE
		);
	});

	it("stays worn until the last wearer lets go, each counted once", () => {
		fakeColorScheme(false);
		const wear = renderUnworn();
		const releaseFirst = wear();
		const releaseSecond = wear();
		releaseFirst();
		releaseFirst();
		expect(probe()).toHaveTextContent("seasonal/light");
		releaseSecond();
		expect(probe()).toHaveTextContent("system/light");
	});

	it("never moves to the seasonal theme, or turns it off, while nothing wears it", () => {
		fakeColorScheme(false);
		localStorage.setItem(PREFERENCE_KEY, "dark");
		const wear = renderUnworn();
		probe().click();
		expect(probe()).toHaveTextContent("system/light");
		expect(localStorage.getItem(SEASONAL_OFF_KEY)).toBeNull();
		wear();
		expect(probe()).toHaveTextContent("seasonal/light");
	});

	it("first leaves the seasonal theme for the stored Dark, which stays stored", () => {
		fakeColorScheme(false);
		localStorage.setItem(PREFERENCE_KEY, "dark");
		const { unmount } = renderOffered(HARVEST);
		probe().click();
		expect(probe()).toHaveTextContent("dark/dark");
		expect(localStorage.getItem(PREFERENCE_KEY)).toBe("dark");
		expect(localStorage.getItem(SEASONAL_OFF_KEY)).toBe("harvest-2030");
		unmount();
		renderOffered(undefined);
		expect(probe()).toHaveTextContent("dark/dark");
	});

	it("leaves for System from then on, so every theme stays reachable", () => {
		fakeColorScheme(false);
		localStorage.setItem(PREFERENCE_KEY, "dark");
		renderOffered(HARVEST);
		const seen: (string | null)[] = [];
		for (let press = 0; press < 6; press++) {
			probe().click();
			seen.push(probe().textContent);
		}
		expect(seen).toEqual([
			"dark/dark",
			"seasonal/light",
			"system/light",
			"light/light",
			"dark/dark",
			"seasonal/light",
		]);
	});
});

describe("JFloorProvider seasonal offer changes", () => {
	beforeEach(() => {
		localStorage.clear();
	});
	afterEach(() => {
		document.documentElement.removeAttribute("data-theme");
	});

	it("reads a changed icon and label live, keeps name and edition, and the preference", () => {
		const [offer, setOffer] = createSignal<SeasonalTheme>(HARVEST);
		let readOffer!: () => SeasonalTheme | undefined;
		let readPreference!: () => ThemePreference;
		function Grab() {
			const theme = useTheme();
			readOffer = theme.seasonal;
			readPreference = theme.preference;
			return null;
		}
		render(() => (
			<JFloorProvider seasonal={offer()}>
				<Wearer />
				<Grab />
			</JFloorProvider>
		));
		expect(readPreference()).toBe("seasonal");
		setOffer({ ...HARVEST, icon: "grade", label: "Alternate" });
		expect(readOffer()).toMatchObject({
			icon: "grade",
			label: "Alternate",
		});
		expect(readPreference()).toBe("seasonal");
		setOffer({ ...HARVEST, name: "other", edition: "other-2031" });
		expect(readOffer()).toMatchObject({
			name: "harvest",
			edition: "harvest-2030",
		});
	});
});
