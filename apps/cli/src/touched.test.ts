import type { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";

import type { CliCommand, CliManifest } from "./manifest.ts";
import { touchedText, touchingCall } from "./touched.ts";

const TASKS_INFO = { noun: "task", plural: "tasks", examples: ["Check the fire extinguishers"], list: "tasks.list", none: "No task" };
const TASK_ARG = { fieldType: { type: "id", tableName: "tasks" }, optional: false };
const TITLE_ARG = { fieldType: { type: "string" }, optional: false };

function command(overrides: Partial<CliCommand>): CliCommand {
	return {
		command: "tasks.create",
		entity: "task",
		describe: "Create a task.",
		whenToUse: "Use to add a task.",
		module: "tasks",
		kind: "mutation",
		functionPath: "tasks:create",
		args: { type: "object", value: { title: TITLE_ARG } },
		done: "created",
		target: "result",
		...overrides,
	};
}

const MANIFEST = {
	fields: {},
	tables: { tasks: TASKS_INFO },
	commands: [],
} as unknown as CliManifest;

/** A client that answers the labels query with the given rows, and records each request. */
function labelsClient(rows: { id: string; label: string }[], requests: unknown[]): ConvexHttpClient {
	return {
		query: (_request: unknown, args: unknown) => {
			requests.push(args);
			return Promise.resolve({ labels: rows });
		},
	} as unknown as ConvexHttpClient;
}

describe("touchingCall", () => {
	it("names a create by the id its result returns, with one label read after the call", async () => {
		const requests: unknown[] = [];
		const { reply, touched } = await touchingCall({
			client: labelsClient([{ id: "k57", label: "Check the fire extinguishers" }], requests),
			manifest: MANIFEST,
			entry: command({}),
			args: { title: "Check the fire extinguishers" },
			run: () => Promise.resolve({ _id: "k57" }),
		});
		expect(reply.isOk()).toBe(true);
		expect(touched).toEqual({ entity: "task", verb: "created", id: "k57", label: "Check the fire extinguishers" });
		expect(requests).toEqual([{ table: "tasks", ids: ["k57"] }]);
	});

	it("names a write by its id arg with the label it has after the call, so a rename shows the new name", async () => {
		const requests: unknown[] = [];
		const entry = command({
			command: "tasks.update",
			functionPath: "tasks:update",
			args: { type: "object", value: { taskId: TASK_ARG } },
			done: "updated",
			target: "taskId",
		});
		const labels = [[{ id: "k57", label: "Old name" }], [{ id: "k57", label: "New name" }]];
		const client = {
			query: (_request: unknown, args: unknown) => {
				requests.push(args);
				return Promise.resolve({ labels: labels.shift() ?? [] });
			},
		} as unknown as ConvexHttpClient;
		const { touched } = await touchingCall({
			client,
			manifest: MANIFEST,
			entry,
			args: { taskId: "k57" },
			run: () => Promise.resolve(null),
		});
		expect(touched).toEqual({ entity: "task", verb: "updated", id: "k57", label: "New name" });
		expect(requests).toEqual([
			{ table: "tasks", ids: ["k57"] },
			{ table: "tasks", ids: ["k57"] },
		]);
	});

	it("keeps the label a record had before the call when the call removed it", async () => {
		const requests: unknown[] = [];
		const entry = command({
			command: "tasks.remove",
			functionPath: "tasks:remove",
			args: { type: "object", value: { taskId: TASK_ARG } },
			done: "removed",
			target: "taskId",
		});
		const labels = [[{ id: "k57", label: "Check the fire extinguishers" }], []];
		const client = {
			query: (_request: unknown, args: unknown) => {
				requests.push(args);
				return Promise.resolve({ labels: labels.shift() ?? [] });
			},
		} as unknown as ConvexHttpClient;
		const { touched } = await touchingCall({
			client,
			manifest: MANIFEST,
			entry,
			args: { taskId: "k57" },
			run: () => Promise.resolve(null),
		});
		expect(touched).toEqual({ entity: "task", verb: "removed", id: "k57", label: "Check the fire extinguishers" });
		expect(requests).toHaveLength(2);
	});

	it("reads no label from a table the server does not declare, and still names the record", async () => {
		const requests: unknown[] = [];
		const entry = command({
			command: "inventory.remove",
			entity: "item",
			module: "inventory",
			functionPath: "inventory:remove",
			args: { type: "object", value: { itemId: { fieldType: { type: "id", tableName: "inventory" }, optional: false } } },
			done: "removed",
			target: "itemId",
		});
		const { touched } = await touchingCall({
			client: labelsClient([], requests),
			manifest: MANIFEST,
			entry,
			args: { itemId: "p1" },
			run: () => Promise.resolve(null),
		});
		expect(touched).toEqual({ entity: "item", verb: "removed", id: "p1" });
		expect(requests).toEqual([]);
	});

	it("names nothing for a write whose target is none, and asks for no label", async () => {
		const requests: unknown[] = [];
		const { touched } = await touchingCall({
			client: labelsClient([], requests),
			manifest: MANIFEST,
			entry: command({ target: "none" }),
			args: { title: "x" },
			run: () => Promise.resolve({ _id: "k57" }),
		});
		expect(touched).toBeUndefined();
		expect(requests).toEqual([]);
	});

	it("names nothing for a write with no declared verb or target", async () => {
		const { touched } = await touchingCall({
			client: labelsClient([], []),
			manifest: MANIFEST,
			entry: command({ done: undefined, target: undefined }),
			args: {},
			run: () => Promise.resolve({ _id: "k57" }),
		});
		expect(touched).toBeUndefined();
	});

	it("names nothing for a read, and a failed write names nothing", async () => {
		const read = await touchingCall({
			client: labelsClient([], []),
			manifest: MANIFEST,
			entry: command({ kind: "query", done: undefined, target: undefined }),
			args: {},
			run: () => Promise.resolve([]),
		});
		expect(read.touched).toBeUndefined();
		const failed = await touchingCall({
			client: labelsClient([], []),
			manifest: MANIFEST,
			entry: command({}),
			args: { title: "x" },
			run: () => Promise.reject(new ConvexError({ code: "Boom", message: "No." })),
		});
		expect(failed.reply.isErr()).toBe(true);
		expect(failed.touched).toBeUndefined();
	});
});

describe("touchedText", () => {
	it("reads the declared verb, the noun, the label and the id", () => {
		expect(touchedText({ entity: "task", verb: "created", label: "Check the fire extinguishers", id: "k57" })).toBe(
			"created task: Check the fire extinguishers (k57)"
		);
	});

	it("escapes a label that carries markup", () => {
		expect(touchedText({ entity: "task", verb: "created", label: "a<b" })).toBe("created task: a&lt;b");
	});
});
