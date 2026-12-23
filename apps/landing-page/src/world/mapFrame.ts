import type { Camera, WorldView } from "./camera.ts";
import {
	europeOrigins,
	origins,
	type WorldCity,
	zurichPoint,
} from "./cities.ts";
import { dotRadius, landAlphas } from "./land.ts";
import { homeShapes, linkShapes, presenceAt, type Point } from "./links.ts";
import type { MapFrame } from "./mapRenderer.ts";
import { worldPoint } from "./projection.ts";

const europePlaces = europeOrigins.map((city) => placeOf(city));
const worldPlaces = origins.map((city) => placeOf(city));
/** Connections from each set run on their own clock, so they never start in step. */
const EUROPE_OFFSET_MS = 1700;
/** The marks on the Europe map are this much larger than the world's: the map is closer. */
const EUROPE_MARK_SIZE = 2;

/** How much the dot of the Europe city `name` shows at `time` (0 to 1): the name shows as much. */
export function europeDotPresence(name: string, time: number) {
	const origin = europeOrigins.findIndex((city) => city.name === name);
	if (origin < 0) return 0;
	return presenceAt(origin, time + EUROPE_OFFSET_MS, europeOrigins.length);
}

function placeOf(city: WorldCity) {
	return worldPoint(city.lon, city.lat);
}

/** Where a map point sits on the canvas under `camera`. */
function onCanvas(point: Point, camera: Camera): Point {
	return {
		x: camera.zurichX + (point.x - zurichPoint.x) * camera.scale,
		y: camera.zurichY + (point.y - zurichPoint.y) * camera.scale,
	};
}

/**
 * Everything the map shows at `time` (milliseconds) for `view`: the land, Zurich
 * and the connections coming in to it. With `isStill` it is one quiet frame:
 * Zurich alone, no connections.
 */
export function mapFrame(
	view: WorldView,
	time: number,
	isStill: boolean,
	europeMarks = EUROPE_MARK_SIZE
): MapFrame {
	const { camera } = view;
	const here = { x: camera.zurichX, y: camera.zurichY };
	const shapes = homeShapes(
		here,
		isStill ? 0 : time,
		1 + (europeMarks - 1) * view.europeLinks
	);
	if (!isStill) {
		shapes.push(
			...linkShapes(
				{
					places: europePlaces.map((point) =>
						onCanvas(point, camera)
					),
					here,
				},
				time + EUROPE_OFFSET_MS,
				{ visible: view.europeLinks, size: europeMarks }
			),
			...linkShapes(
				{
					places: worldPlaces.map((point) => onCanvas(point, camera)),
					here,
				},
				time,
				{ visible: view.links, size: 1 }
			)
		);
	}
	return {
		camera,
		alphas: landAlphas(camera.scale, view.reveal),
		radius: dotRadius(camera.scale),
		shapes,
	};
}
