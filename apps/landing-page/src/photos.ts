import type { Picture } from "vite-imagetools";

import community from "./photos/community.webp?w=640;1280;1920;2560;3840&format=avif;webp&quality=65&effort=2&as=picture";
import desks from "./photos/desks.webp?w=640;1280;1920&format=avif;webp&effort=2&as=picture";
import event from "./photos/event.webp?w=640;1280;1920&format=avif;webp&effort=2&as=picture";
import hackathon from "./photos/hackathon.webp?w=640;1280;1600&format=avif;webp&effort=2&as=picture";
import loungeMotion from "./photos/lounge-motion.webp?w=640;1086&format=avif;webp&effort=2&as=picture";
import renovation from "./photos/renovation.webp?w=640;1280;1600&format=avif;webp&effort=2&as=picture";
import robot from "./photos/robot.webp?w=640;1280;1600&format=avif;webp&effort=2&as=picture";
import sofas from "./photos/sofas.webp?w=640;1280;1600&format=avif;webp&effort=2&as=picture";
import table from "./photos/table.webp?w=640;1280;1920&format=avif;webp&effort=2&as=picture";
import team from "./photos/team.webp?w=640;1280;1600&format=avif;webp&effort=2&as=picture";

/** A photo in every size and format the build made of it. */
export type PhotoFile = { picture: Picture; alt: string };
/**
 * The story told by the photo block. Swap `photo` for new files freely: the
 * original goes in `photos/`, and its import names the sizes the build makes.
 */
const photos = {
	community: {
		picture: community,
		alt: "A packed room of founders and builders posing together for a community portrait",
	},
	renovation: {
		picture: renovation,
		alt: "The crew celebrating in the empty floor after painting it together",
	},
	event: {
		picture: event,
		alt: "A full room listening to a talk beside the J on the wall",
	},
	desks: {
		picture: desks,
		alt: "A bright room full of people building at shared desks",
	},
	loungeMotion: {
		picture: loungeMotion,
		alt: "Black-and-white view of the lounge with people walking past the J wall mark",
	},
	team: {
		picture: team,
		alt: "Teammates working together on laptops, one laughing",
	},
	robot: {
		picture: robot,
		alt: "A robot arm built from white parts on a desk, sorting toy bricks",
	},
	hackathon: {
		picture: hackathon,
		alt: "A team huddled around a table at a hackathon",
	},
	sofas: {
		picture: sofas,
		alt: "People relaxing on the sofas in the lounge",
	},
	table: {
		picture: table,
		alt: "People talking over laptops around a shared table",
	},
};
/** The backdrop of the map chapter: the space itself, people in motion. */
export const mapPhoto = { ...photos.loungeMotion, position: "50% 60%" };
/** The pictures around the map card, in slot order: top left, bottom left, top right, bottom right. */
export const chapterPhotos = [
	{ ...photos.team, position: "40% 50%" },
	{ ...photos.robot, position: "45% 50%" },
	{ ...photos.hackathon, position: "50% 60%" },
	{ ...photos.sofas, position: "60% 55%" },
];
/** Scene 0 is "the people": it opens the story, the rest follow in order. */
export const storyScenes = [
	{
		headline: "This is us.",
		line: "Builders. Founders. Serial entrepreneurs. Researchers. Big-tech dropouts.\nDifferent life stories. All in the same room.",
		photo: { ...photos.community, position: "50% 72%" },
	},
	{
		headline: "No batches.",
		line: "Join when you are ready, not when a cohort starts.",
		photo: { ...photos.table, position: "50% 60%" },
	},
	{
		headline: "No programs.",
		line: "Nothing to graduate from. Build your own way.",
		photo: { ...photos.renovation, position: "40% 50%" },
	},
	{
		headline: "Every path in.",
		line: "Research, product, sales, art, a first job or a third company.",
		photo: { ...photos.desks, position: "50% 50%" },
	},
	{
		headline: "Built around each other.",
		line: "Events that put the people in the room in touch.",
		photo: { ...photos.event, position: "0% 50%" },
	},
];
