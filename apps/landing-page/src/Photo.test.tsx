import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, it } from "vitest";

import { Photo } from "./Photo.tsx";
import { chapterPhotos, mapPhoto, storyScenes } from "./photos.ts";

afterEach(cleanup);

function widthsIn(element: Element | null) {
	const srcset = element?.getAttribute("srcset") ?? "";
	return srcset.split(", ").map((candidate) => candidate.split(" ").at(-1));
}

it("offers every width as AVIF first and WebP as the fallback", () => {
	const { container } = render(() => (
		<Photo photo={mapPhoto} sizes="100vw" alt="The lounge" />
	));
	const source = container.querySelector("picture > source");
	expect(source?.getAttribute("type")).toBe("image/avif");
	expect(widthsIn(source)).toEqual(["640w", "1086w"]);
	const image = screen.getByRole("img", { name: "The lounge" });
	expect(widthsIn(image)).toEqual(["640w", "1086w"]);
	expect(image.getAttribute("sizes")).toBe("100vw");
});

it("has a phone size of every photo", () => {
	const photos = [
		mapPhoto,
		...chapterPhotos,
		...storyScenes.map((scene) => scene.photo),
	];
	for (const photo of photos)
		expect(photo.picture.sources.avif).toContain(" 640w");
});
