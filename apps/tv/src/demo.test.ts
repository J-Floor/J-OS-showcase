import { expect, it } from "vitest";

import { createDemo, DEMO_LINKEDIN_URL, DEMO_WEBSITE_URL } from "./demo.ts";

it("starts on the logo page and flips pages", () => {
	const demo = createDemo();
	expect(demo.current()).toBe("logo");
	const [logo, links] = [...demo.element.children] as HTMLElement[];
	expect(logo?.hidden).toBe(false);
	expect(links?.hidden).toBe(true);
	demo.show("links");
	expect(demo.current()).toBe("links");
	expect(logo?.hidden).toBe(true);
	expect(links?.hidden).toBe(false);
});

it("puts the logo above the website QR on the left and the LinkedIn QR on the right", () => {
	const links = createDemo().element.querySelector(".tv-demo-links-page");
	expect(links?.firstElementChild?.className).toContain("tv-demo-logo");
	const columns = [...(links?.querySelectorAll(".tv-demo-column") ?? [])];
	expect(columns.map((column) => column.textContent)).toEqual([
		"thejfloor.com",
		"LinkedIn",
	]);
	expect(columns.every((column) => column.querySelector("svg"))).toBe(true);
	expect(DEMO_WEBSITE_URL).toBe("https://thejfloor.com");
	expect(DEMO_LINKEDIN_URL).toBe("https://www.linkedin.com/company/j-floor/");
});
