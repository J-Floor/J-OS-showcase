import { type JSX, Show } from "solid-js";

import { useWeather } from "../../shared/weather.ts";

import styles from "./WeatherCredit.module.scss";

const SOURCE = "https://open-meteo.com/";

/** Credits the source of the weather, as its licence asks, while there is a
 *  reading. */
export function WeatherCredit(): JSX.Element {
	const weather = useWeather();
	return (
		<Show when={weather()}>
			<p class={styles.credit}>
				Weather data by{" "}
				<a href={SOURCE} target="_blank" rel="noopener noreferrer">
					Open-Meteo.com
				</a>
			</p>
		</Show>
	);
}
