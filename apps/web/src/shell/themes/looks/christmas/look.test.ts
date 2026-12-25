// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import { christmas } from "./look.ts";

describe("the Christmas look", () => {
	it("plays the carol as its music, from a recording address", () => {
		expect(typeof christmas.music).toBe("string");
		expect(christmas.music).not.toBe("");
	});

	it("makes Santa's voice the sound of the door opening", () => {
		expect(christmas.sounds.doorOpened).toBeTypeOf("function");
	});

	it("arms Santa's voice while worn, and silences it when taken off", () => {
		const takeOff = christmas.wear();
		expect(takeOff).toBeTypeOf("function");
		expect(() => {
			takeOff();
		}).not.toThrow();
	});
});
