// @vitest-environment happy-dom
import { createRoot, createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createLook } from "./createLook.ts";
import type { Look } from "./look.ts";

type Name = "first" | "second";

const FIRST: Look = { music: "first.mp3" };
const SECOND: Look = { music: "second.mp3" };

function ignore(): void {
	// A promise the test settles by hand has no use for this default.
}

/** A promise the test settles by hand. */
function resolvers() {
	let resolve: (value: Look) => void = ignore;
	let reject: (reason: Error) => void = ignore;
	const promise = new Promise<Look>((onResolve, onReject) => {
		resolve = onResolve;
		reject = onReject;
	});
	return { promise, resolve, reject };
}

function setup(start: Name | undefined) {
	const answers = {
		first: resolvers(),
		second: resolvers(),
	};
	const load = {
		first: vi.fn(() => answers.first.promise),
		second: vi.fn(() => answers.second.promise),
	};
	const [name, setName] = createSignal<Name | undefined>(start);
	const look = createRoot(() =>
		createLook<Name>(name, {
			first: { load: load.first },
			second: { load: load.second },
		})
	);
	return { answers, load, setName, look };
}

async function settle(): Promise<void> {
	await new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("createLook", () => {
	it("loads only the look that is named, and shows it once it is there", async () => {
		const { answers, load, look } = setup("first");
		expect(look()).toBeUndefined();
		expect(load.second).not.toHaveBeenCalled();
		answers.first.resolve(FIRST);
		await settle();
		expect(look()).toEqual(FIRST);
	});

	it("drops a look that arrives after the name changed", async () => {
		const { answers, setName, look } = setup("first");
		setName("second");
		answers.second.resolve(SECOND);
		await settle();
		answers.first.resolve(FIRST);
		await settle();
		expect(look()).toEqual(SECOND);
	});

	it("takes the look off when nothing is named", async () => {
		const { answers, setName, look } = setup("first");
		answers.first.resolve(FIRST);
		await settle();
		setName(undefined);
		expect(look()).toBeUndefined();
	});

	it("fills no slot and says so once when a look does not load", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const { answers, look } = setup("first");
		answers.first.reject(new Error("offline"));
		await settle();
		expect(look()).toEqual({});
		expect(log).toHaveBeenCalledTimes(1);
	});
});
