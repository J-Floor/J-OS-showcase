// Provider-agnostic weather model: the type and a test seam, the same seam
// the occupancy counter has. A new weather source is a new implementation of
// WeatherProvider, not a change here.
import type { ResultAsync } from "neverthrow";

import type { WeatherError } from "../errors/weather.ts";
import { createProviderSeam } from "../providerSeam.ts";

import type { Reading } from "./look.ts";

export type WeatherProvider = {
	/** One read of the current weather in Zurich. Never retried. */
	read(): ResultAsync<Reading, WeatherError>;
};

const seam = createProviderSeam<WeatherProvider>();

/** Sets the provider a test uses, see `createProviderSeam`. */
export const setWeatherProviderForTests = seam.inject;

/** The provider a test set. */
export const injectedWeatherProvider = seam.injected;
