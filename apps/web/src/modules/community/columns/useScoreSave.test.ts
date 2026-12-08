// @vitest-environment happy-dom
import { ConvexError } from "convex/values";
import { createRoot, createSignal } from "solid-js";
import { expect, test, vi } from "vitest";

const { setScore } = vi.hoisted(() => ({ setScore: vi.fn() }));

vi.mock("convex-solidjs", () => ({
	useMutation: () => ({ mutateAsync: setScore }),
}));

import type { Id } from "../../../../convex/_generated/dataModel";

import { useScoreSave } from "./useScoreSave.ts";

const forbidden = new ConvexError({
	code: "Forbidden",
	message: "You can't do that.",
});

function deferredRejection() {
	let reject!: (reason: unknown) => void;
	const promise = new Promise<unknown>((_resolve, rejectPromise) => {
		reject = rejectPromise;
	});
	return { promise, reject };
}

function setup(initialId: string) {
	return createRoot((dispose) => {
		const [personId, setPersonId] = createSignal(initialId);
		const score = useScoreSave({
			personId: () => personId() as Id<"people">,
			currentScore: () => 3,
			canScore: () => true,
		});
		return { ...score, setPersonId, dispose };
	});
}

test("a refused score shows its reason and resolves to an Err, so the box reverts", async () => {
	setScore.mockRejectedValueOnce(forbidden);
	const form = setup("p1");
	expect(form.display()).toBe("3");
	const result = await form.save(7, "p1" as Id<"people">);
	expect(result?.isErr()).toBe(true);
	expect(form.error()).toBe("You can't do that.");
	form.dispose();
});

test("a score saved to the row it began on resolves to the mutation's Ok", async () => {
	setScore.mockReset();
	setScore.mockResolvedValueOnce(null);
	const form = setup("p1");
	const result = await form.save(5, "p1" as Id<"people">);
	expect(result?.isOk()).toBe(true);
	expect(setScore).toHaveBeenLastCalledWith({ personId: "p1", value: 5 });
	form.dispose();
});

test("a save goes to the key it is given, not to the row now shown", () => {
	setScore.mockReset();
	setScore.mockResolvedValueOnce(null);
	const form = setup("p2");
	void form.save(7, "p1" as Id<"people">);
	form.dispose();
	expect(setScore).toHaveBeenCalledWith({ personId: "p1", value: 7 });
});

test("a score the viewer may not give is refused and sends nothing", async () => {
	setScore.mockReset();
	const form = createRoot((dispose) => {
		const score = useScoreSave({
			personId: () => "p1" as Id<"people">,
			currentScore: () => 3,
			canScore: () => false,
		});
		return { ...score, dispose };
	});
	const result = await form.save(7, "p1" as Id<"people">);
	expect(result?.isErr()).toBe(true);
	expect(setScore).not.toHaveBeenCalled();
	form.dispose();
});

test("a late refusal for the previous person is not shown on the next", async () => {
	const deferred = deferredRejection();
	setScore.mockReturnValueOnce(deferred.promise);
	const form = setup("p1");
	void form.save(7, "p1" as Id<"people">);
	form.setPersonId("p2");
	deferred.reject(forbidden);
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(form.error()).toBeNull();
	form.dispose();
});

test("a refused save for the person the edit began on is not shown under the next person", async () => {
	const deferred = deferredRejection();
	setScore.mockReturnValueOnce(deferred.promise);
	const form = setup("p1");
	const saved = form.save(7, "p1" as Id<"people">);
	form.setPersonId("p2");
	deferred.reject(forbidden);
	await saved;
	expect(form.error()).toBeNull();
	form.dispose();
});

test("a save that begins after a person switch, for the previous person, is not shown on the new one", async () => {
	setScore.mockReset();
	const deferred = deferredRejection();
	setScore.mockReturnValueOnce(deferred.promise);
	const form = setup("p1");
	form.setPersonId("p2");
	const saved = form.save(7, "p1" as Id<"people">);
	deferred.reject(forbidden);
	await saved;
	expect(setScore).toHaveBeenCalledWith({ personId: "p1", value: 7 });
	expect(form.error()).toBeNull();
	form.dispose();
});
