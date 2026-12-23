/** The map's projection: the Europe map's own, extended to the whole world. */
const ZURICH_LON = 8.54;
const ZURICH_LAT = 47.37;
const HALF_LON = 26;
const HALF_LAT = 22;
const UNITS_TALL = 1000;
const LAT_SPAN = 22;
const HALF_TURN = 180;
const RAD = Math.PI / HALF_TURN;

export const UNITS_PER_DEGREE = UNITS_TALL / LAT_SPAN;
const SQUEEZE = Math.cos(ZURICH_LAT * RAD);

/** A place on the map grid, in the same units as the Europe dot map. */
export function worldPoint(lon: number, lat: number) {
	return {
		x: (lon - ZURICH_LON + HALF_LON) * SQUEEZE * UNITS_PER_DEGREE,
		y: (ZURICH_LAT + HALF_LAT - lat) * UNITS_PER_DEGREE,
	};
}

export const degrees = RAD;
