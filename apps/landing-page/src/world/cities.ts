import { worldPoint } from "./projection.ts";

export type WorldCity = { name: string; lon: number; lat: number };

export const zurichCity: WorldCity = { name: "Zurich", lon: 8.54, lat: 47.37 };

/**
 * Places the connections come in from, a few on every continent. The names
 * are only for reading this list: the map never writes them.
 */
export const origins: readonly WorldCity[] = [
	{ name: "San Francisco", lon: -122.42, lat: 37.77 },
	{ name: "New York", lon: -74.0, lat: 40.71 },
	{ name: "Austin", lon: -97.74, lat: 30.27 },
	{ name: "Toronto", lon: -79.38, lat: 43.65 },
	{ name: "Mexico City", lon: -99.13, lat: 19.43 },
	{ name: "São Paulo", lon: -46.63, lat: -23.55 },
	{ name: "Rio de Janeiro", lon: -43.17, lat: -22.91 },
	{ name: "Buenos Aires", lon: -58.38, lat: -34.6 },
	{ name: "Cape Town", lon: 18.42, lat: -33.92 },
	{ name: "Johannesburg", lon: 28.05, lat: -26.2 },
	{ name: "Nairobi", lon: 36.82, lat: -1.29 },
	{ name: "Lagos", lon: 3.38, lat: 6.52 },
	{ name: "Dubai", lon: 55.27, lat: 25.2 },
	{ name: "Bangalore", lon: 77.59, lat: 12.97 },
	{ name: "Singapore", lon: 103.82, lat: 1.35 },
	{ name: "Shenzhen", lon: 114.06, lat: 22.54 },
	{ name: "Tokyo", lon: 139.69, lat: 35.68 },
	{ name: "Sydney", lon: 151.21, lat: -33.87 },
	{ name: "Melbourne", lon: 144.96, lat: -37.81 },
];

export const zurichPoint = worldPoint(zurichCity.lon, zurichCity.lat);

/** Where connections come in from across Europe: the same look, nearer to home. */
export const europeOrigins: readonly WorldCity[] = [
	{ name: "London", lon: -0.13, lat: 51.51 },
	{ name: "Paris", lon: 2.35, lat: 48.86 },
	{ name: "Munich", lon: 11.58, lat: 48.14 },
	{ name: "Berlin", lon: 13.4, lat: 52.52 },
	{ name: "Milan", lon: 9.19, lat: 45.46 },
	{ name: "Stockholm", lon: 18.07, lat: 59.33 },
	{ name: "Helsinki", lon: 24.94, lat: 60.17 },
	{ name: "Dublin", lon: -6.26, lat: 53.35 },
	{ name: "Lisbon", lon: -9.14, lat: 38.72 },
	{ name: "Madrid", lon: -3.7, lat: 40.42 },
	{ name: "Amsterdam", lon: 4.9, lat: 52.37 },
	{ name: "Copenhagen", lon: 12.57, lat: 55.68 },
	{ name: "Oslo", lon: 10.75, lat: 59.91 },
	{ name: "Vienna", lon: 16.37, lat: 48.21 },
	{ name: "Warsaw", lon: 21.01, lat: 52.23 },
	{ name: "Rome", lon: 12.5, lat: 41.9 },
	{ name: "Athens", lon: 23.73, lat: 37.98 },
];

/** The few places the Europe map names. */
export const mapLabels: readonly WorldCity[] = [
	zurichCity,
	...europeOrigins.filter((city) =>
		["Munich", "Stockholm", "London"].includes(city.name)
	),
];
