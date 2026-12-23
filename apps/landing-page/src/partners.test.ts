import { existsSync } from "node:fs";

import { expect, it } from "vitest";

import { partnerGroups, partners } from "./partners.ts";

it("publishes the complete categorized catalogue with local artwork", () => {
	expect(partners).toHaveLength(50);
	expect(new Set(partners.map((partner) => partner.name)).size).toBe(50);
	expect(
		partnerGroups.map(
			(group) =>
				partners.filter((partner) => partner.group === group.id).length
		)
	).toEqual([9, 6, 35]);
	for (const partner of partners) {
		expect(new URL(partner.url).protocol).toBe("https:");
		expect(
			existsSync(
				`${process.cwd()}/public/assets/partners/${partner.file}`
			)
		).toBe(true);
	}
	expect(partners.find((partner) => partner.name === "Swisscom")?.group).toBe(
		"contributors"
	);
	expect(partners.find((partner) => partner.name === "Alfred")?.group).toBe(
		"sponsors"
	);
});
