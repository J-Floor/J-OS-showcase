import { type EventSite, withoutTrailingSlashes } from "./eventSite.ts";

/** Luma: its event pages on three addresses, one address per event, and its pictures on its own CDN. */
export const luma: EventSite = {
	name: "Luma",
	pagesOn: ["luma.com", "www.luma.com", "lu.ma"],
	picturesOn: ["images.lumacdn.com"],
	sameLinkFor: (page) =>
		`https://luma.com${withoutTrailingSlashes(page.pathname)}`,
};
