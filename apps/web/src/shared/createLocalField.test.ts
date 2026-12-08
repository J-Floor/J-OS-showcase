import { expect, test } from "vitest";

import { createLocalField } from "./createLocalField.ts";

test("starts at its initial value and reads it through the field", () => {
	const local = createLocalField("A");
	expect(local.value()).toBe("A");
	expect(local.field.value()).toBe("A");
});

test("a commit sets the value and returns no Result, so nothing is written", () => {
	const local = createLocalField<string | null>(null);
	const result = local.field.commit("Oak");
	expect(local.field.value()).toBe("Oak");
	expect(result).toBeUndefined();
});

test("set and commit write the same local value", () => {
	const local = createLocalField(0);
	local.set(3);
	expect(local.value()).toBe(3);
	local.field.commit(7);
	expect(local.value()).toBe(7);
});
