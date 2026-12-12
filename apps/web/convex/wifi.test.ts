import { convexTest, type TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { activityShapes } from "../test-stubs/activityRows.ts";
import { someoneIn } from "../test-stubs/someoneIn.ts";

import { api } from "./_generated/api";
import { readWifi } from "./lib/wifi.ts";
import schema from "./schema.ts";

const modules = import.meta.glob("./**/*.*s");

describe("wifi.get", () => {
	it("throws when no wifiConfig row has been written", async () => {
		const backend = convexTest(schema, modules);
		const asMember = await someoneIn("member").signsInTo(backend);
		await expect(asMember.query(api.wifi.get, {})).toBeRefusedAs(
			"WifiNotConfigured"
		);
	});

	it("returns the wifiConfig row when one has been written", async () => {
		const backend = convexTest(schema, modules);
		const asMember = await someoneIn("member").signsInTo(backend);
		await backend.run((context) =>
			context.db.insert("wifiConfig", {
				ssid: "Custom SSID",
				password: "custom-pass",
			})
		);

		const result = await asMember.query(api.wifi.get, {});

		expect(result).toEqual({
			ssid: "Custom SSID",
			password: "custom-pass",
		});
	});

	it("rejects an unauthenticated caller", async () => {
		const backend = convexTest(schema, modules);
		await expect(backend.query(api.wifi.get, {})).toBeRefusedAs(
			"NotAuthenticated"
		);
	});

	it("rejects a signed-in identity with no person row (open sign-up)", async () => {
		const backend = convexTest(schema, modules);
		const asStranger = backend.withIdentity({
			email: "stranger@example.com",
		});
		await expect(asStranger.query(api.wifi.get, {})).toBeRefusedAs(
			"Forbidden"
		);
	});

	it("rejects a visitor tier (registration-only, no space access)", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) =>
			context.db.insert("people", {
				email: "vera@example.com",
				firstName: "Vera",
				lastName: "Visitor",
				tier: "visitor",
				stage: "verified",
				stageSince: Date.now(),
			})
		);
		const asVisitor = backend.withIdentity({ email: "vera@example.com" });
		await expect(asVisitor.query(api.wifi.get, {})).toBeRefusedAs(
			"Forbidden"
		);
	});
});

describe("wifi.update", () => {
	it("rejects a non-board caller (requireCaller(...).toBeAmong)", async () => {
		const backend = convexTest(schema, modules);
		const asMember = await someoneIn("member").signsInTo(backend);
		await expect(
			asMember.mutation(api.wifi.update, {
				ssid: "New SSID",
				password: "new-pass",
			})
		).toBeRefusedAs("Forbidden");
	});

	it("rejects an empty ssid after trim", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await expect(
			board.mutation(api.wifi.update, {
				ssid: "   ",
				password: "new-pass",
			})
		).toBeRefusedAs("WifiSsidRequired");
	});

	it("rejects an empty password after trim", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await expect(
			board.mutation(api.wifi.update, {
				ssid: "New SSID",
				password: "   ",
			})
		).toBeRefusedAs("WifiPasswordRequired");
	});

	it("upserts the singleton row, and get reflects it after", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);

		await board.mutation(api.wifi.update, {
			ssid: "First SSID",
			password: "first-pass",
		});
		expect(await board.query(api.wifi.get, {})).toEqual({
			ssid: "First SSID",
			password: "first-pass",
		});

		// A second update patches the existing row rather than inserting a
		// second one.
		await board.mutation(api.wifi.update, {
			ssid: "Second SSID",
			password: "second-pass",
		});
		expect(await board.query(api.wifi.get, {})).toEqual({
			ssid: "Second SSID",
			password: "second-pass",
		});
		const rows = await backend.run((context) =>
			context.db.query("wifiConfig").collect()
		);
		expect(rows).toHaveLength(1);
	});

	it("stores the passphrase verbatim, including surrounding spaces", async () => {
		// A WPA passphrase may legitimately contain leading/trailing spaces;
		// update validates it is non-blank but must NOT trim what it stores. If a
		// future change trims args.password, this goes red.
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await board.mutation(api.wifi.update, {
			ssid: "Spaced SSID",
			password: "  pass with spaces  ",
		});
		expect(await board.query(api.wifi.get, {})).toEqual({
			ssid: "Spaced SSID",
			password: "  pass with spaces  ",
		});
	});

	it("rejects an over-long ssid and password", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await expect(
			board.mutation(api.wifi.update, {
				ssid: "s".repeat(65),
				password: "ok",
			})
		).toBeRefusedAs("FieldTooLong");
		await expect(
			board.mutation(api.wifi.update, {
				ssid: "ok",
				password: "p".repeat(129),
			})
		).toBeRefusedAs("FieldTooLong");
	});
});

describe("readWifi", () => {
	it("returns a WifiNotConfigured error when no row exists", async () => {
		const backend = convexTest(schema, modules);
		const failure = await backend.run(async (context) => {
			const result = await readWifi(context.db);
			return result.isErr() ? result.error.type : null;
		});
		expect(failure).toBe("WifiNotConfigured");
	});

	it("returns the credentials once a row exists", async () => {
		const backend = convexTest(schema, modules);
		await backend.run((context) =>
			context.db.insert("wifiConfig", { ssid: "net", password: "pw" })
		);
		const credentials = await backend.run(async (context) => {
			const result = await readWifi(context.db);
			return result.isOk() ? result.value : null;
		});
		expect(credentials).toEqual({
			ssid: "net",
			password: "pw",
		});
	});
});

async function loggedCount(backend: TestConvex<typeof schema>) {
	const rows = await activityShapes(backend);
	return rows.length;
}

async function wifiId(backend: TestConvex<typeof schema>) {
	const row = await backend.run((context) =>
		context.db.query("wifiConfig").first()
	);
	if (!row) throw new Error("no wifiConfig row");
	return row._id;
}

describe("wifi.update activity log", () => {
	it("logs one wifi.updated row naming the fields, never their values", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await board.mutation(api.wifi.update, {
			ssid: "Example Net",
			password: "example-pass",
		});
		const id = await wifiId(backend);
		expect(await activityShapes(backend)).toEqual([
			{
				kind: "wifi.updated",
				actor: "person",
				actorId: board.id,
				personId: undefined,
				entity: `wifiConfig:${id}`,
				related: undefined,
				label: "Wi-Fi",
				details: { type: "fields", fields: ["ssid", "password"] },
			},
		]);
	});

	it("logs only the password name when only the password changes", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await board.mutation(api.wifi.update, {
			ssid: "Example Net",
			password: "first-pass",
		});
		await board.mutation(api.wifi.update, {
			ssid: "Example Net",
			password: "second-pass",
		});
		const rows = await activityShapes(backend);
		expect(rows).toHaveLength(2);
		expect(rows[1]?.details).toEqual({
			type: "fields",
			fields: ["password"],
		});
		expect(JSON.stringify(rows)).not.toContain("second-pass");
		expect(JSON.stringify(rows)).not.toContain("Example Net");
	});

	it("logs only the ssid name when only the ssid changes, never either SSID", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await board.mutation(api.wifi.update, {
			ssid: "Old Net",
			password: "example-pass",
		});
		await board.mutation(api.wifi.update, {
			ssid: "New Net",
			password: "example-pass",
		});
		const rows = await activityShapes(backend);
		expect(rows).toHaveLength(2);
		expect(rows[1]?.details).toEqual({ type: "fields", fields: ["ssid"] });
		const text = JSON.stringify(rows);
		expect(text).not.toContain("Old Net");
		expect(text).not.toContain("New Net");
	});

	it("logs nothing when the save changes nothing", async () => {
		const backend = convexTest(schema, modules);
		const board = await someoneIn("board").signsInTo(backend);
		await board.mutation(api.wifi.update, {
			ssid: "Example Net",
			password: "example-pass",
		});
		const before = await loggedCount(backend);
		await board.mutation(api.wifi.update, {
			ssid: "Example Net",
			password: "example-pass",
		});
		expect(await activityShapes(backend)).toHaveLength(before);
	});
});
