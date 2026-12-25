import type { FunctionReturnType } from "convex/server";
import {
	type Accessor,
	catchError,
	createEffect,
	createSignal,
} from "solid-js";

import { api } from "../../convex/_generated/api";
import { useCan } from "../lib/ability.tsx";

import { useQuery } from "./data/useQuery.ts";

type Weather = NonNullable<FunctionReturnType<typeof api.weather.current>>;

/** The weather in Zurich now. Undefined while it loads, when there is no fresh
 *  reading, for a person who may not see the space's information, and when the
 *  query fails: a failed query throws to the nearest error boundary, and the
 *  weather is only decoration, so it must not take a page down. */
export function useWeather(): Accessor<Weather | undefined> {
	const can = useCan();
	const [weather, setWeather] = createSignal<Weather>();
	catchError(
		() => {
			const answer = useQuery(api.weather.current, {}, () => ({
				enabled: can.I("view").the("SpaceInfo"),
			}));
			createEffect(() => {
				setWeather(answer.data() ?? undefined);
			});
		},
		() => {
			setWeather(undefined);
		}
	);
	return weather;
}
