import { describe, expect, it } from "vitest";

import { manifest as generated } from "../../web/convex/cli/manifest.generated.ts";
import { fixtureManifest } from "./fixtures/manifest.fixture.ts";

describe("fixture manifest", () => {
	it("has the same modules as the web manifest the server publishes", () => {
		expect(fixtureManifest.modules).toEqual(generated.modules);
	});

	it("has the same tables as the web manifest the server publishes", () => {
		expect(fixtureManifest.tables).toEqual(generated.tables);
	});
});
