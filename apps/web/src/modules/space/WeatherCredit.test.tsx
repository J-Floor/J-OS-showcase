// @vitest-environment happy-dom
import { render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

const [weather, setWeather] = createSignal<object | undefined>();

vi.mock("../../shared/weather.ts", () => ({ useWeather: () => weather }));

import { WeatherCredit } from "./WeatherCredit.tsx";

afterEach(() => {
	setWeather(undefined);
});

describe("WeatherCredit", () => {
	it("credits and links the source only while there is weather", () => {
		render(() => <WeatherCredit />);
		expect(screen.queryByRole("link")).toBeNull();
		setWeather({ look: "rain" });
		expect(
			screen.getByRole("link", { name: "Open-Meteo.com" })
		).toHaveAttribute("href", "https://open-meteo.com/");
	});
});
