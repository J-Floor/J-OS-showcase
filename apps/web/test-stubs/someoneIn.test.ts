import { convexTest } from "convex-test";
import { expect, test } from "vitest";

import { api } from "../convex/_generated/api";
import schema from "../convex/schema.ts";

import { someoneIn } from "./someoneIn.ts";

const modules = import.meta.glob("../convex/**/*.*s");

test("someoneIn(tier).signsInTo(backend) seeds the person and signs them in", async () => {
	const backend = convexTest(schema, modules);
	const board = await someoneIn("board").signsInTo(backend);
	const row = await backend.run((context) => context.db.get(board.id));
	expect(row?.tier).toBe("board");
	await expect(
		board.query(api.tvContent.listConfigSlides, {})
	).resolves.toBeDefined();
});

test("a tier that may not manage the Space is refused the same query", async () => {
	const backend = convexTest(schema, modules);
	const member = await someoneIn("member").signsInTo(backend);
	await expect(
		member.query(api.tvContent.listConfigSlides, {})
	).toBeRefusedAs("Forbidden");
});

test("each call is a different person", async () => {
	const backend = convexTest(schema, modules);
	const first = await someoneIn("member").signsInTo(backend);
	const second = await someoneIn("member").signsInTo(backend);
	expect(first.id).not.toBe(second.id);
});

test("a mixed-case email is stored normalized and still links and resolves", async () => {
	const backend = convexTest(schema, modules);
	const board = await someoneIn("board", {
		email: "Board.Member@Example.COM",
	}).signsInTo(backend);
	const row = await backend.run((context) => context.db.get(board.id));
	expect(row?.email).toBe("board.member@example.com");
	await expect(
		board.query(api.tvContent.listConfigSlides, {})
	).resolves.toBeDefined();
});
