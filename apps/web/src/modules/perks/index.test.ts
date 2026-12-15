// @vitest-environment happy-dom
import { getFunctionName } from "convex/server";
import { expect, test } from "vitest";

import { perksModule } from "./index.ts";

test("the Perks page sits at /perks, behind view Perks, under the perks icon", () => {
	expect(perksModule).toMatchObject({
		id: "perks",
		label: "Perks",
		path: "/perks",
		subject: "Perks",
		icon: "featured_seasonal_and_gifts",
	});
});

test("a visit is warmed with the perks list and the viewer's open requests", () => {
	expect(
		perksModule.listQueries?.map(({ query }) => getFunctionName(query))
	).toEqual(["perks:listPerks", "perkRequests:myOpenPerkRequests"]);
});
