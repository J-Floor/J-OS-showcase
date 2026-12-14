import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { clearRecords, loadRecord, removeRecord, saveRecord, type ApprovalRecord } from "./approvalRecord.ts";

const RECORD: ApprovalRecord = {
	id: "a1",
	url: "https://example.com/cli/approve?id=a1",
	expiresAtMs: Date.parse("2026-12-12T13:10:00Z"),
	argv: ["perks", "decide", "--approve"],
	items: [{ command: "perks.decide", args: { requestId: "p1", approve: true } }],
};

function newHome(): string {
	return mkdtempSync(join(tmpdir(), "jfloor-record-"));
}

describe("saveRecord", () => {
	it("refuses a server id that cannot name a file, and writes nothing", () => {
		const home = newHome();
		const saved = saveRecord(home, "prod", { ...RECORD, id: "../escape" });
		expect(saved.isErr()).toBe(true);
		expect(() => statSync(join(home, ".cache", "jfloor", "approvals", "prod"))).toThrow();
	});

	it("sets the approvals folder to 0700 even when an earlier run left it open", () => {
		const home = newHome();
		const folder = join(home, ".cache", "jfloor", "approvals", "prod");
		mkdirSync(folder, { recursive: true, mode: 0o755 });
		saveRecord(home, "prod", RECORD);
		expect(statSync(folder).mode & 0o777).toBe(0o700);
	});

	it("replaces a symlink at the record path rather than writing through it", () => {
		const home = newHome();
		const folder = join(home, ".cache", "jfloor", "approvals", "prod");
		mkdirSync(folder, { recursive: true });
		const outside = join(home, "outside.txt");
		writeFileSync(outside, "untouched");
		symlinkSync(outside, join(folder, "a1.json"));
		const saved = saveRecord(home, "prod", RECORD);
		expect(saved.isOk()).toBe(true);
		expect(readFileSync(outside, "utf8")).toBe("untouched");
		expect(statSync(join(folder, "a1.json")).mode & 0o777).toBe(0o600);
	});
});

describe("stored approvals per deployment", () => {
	it("keeps one deployment's approvals apart from another's", async () => {
		const home = newHome();
		saveRecord(home, "prod", RECORD);
		const fromProduction = await loadRecord(home, "prod", "a1");
		const staging = await loadRecord(home, "staging", "a1");
		expect(fromProduction.isOk()).toBe(true);
		expect(staging.isErr()).toBe(true);
	});

	it("removes one record, and clears a whole deployment without touching the others", async () => {
		const home = newHome();
		saveRecord(home, "prod", RECORD);
		saveRecord(home, "staging", RECORD);
		removeRecord(home, "prod", "a1");
		const removed = await loadRecord(home, "prod", "a1");
		expect(removed.isErr()).toBe(true);
		clearRecords(home, "staging");
		const cleared = await loadRecord(home, "staging", "a1");
		expect(cleared.isErr()).toBe(true);
		saveRecord(home, "prod", { ...RECORD, id: "a2" });
		const second = await loadRecord(home, "prod", "a2");
		expect(second.isOk()).toBe(true);
	});

	it("prunes the expired records of its deployment when it saves", () => {
		const home = newHome();
		saveRecord(home, "prod", { ...RECORD, id: "old", expiresAtMs: Date.now() - 1 });
		saveRecord(home, "prod", { ...RECORD, id: "fresh", expiresAtMs: Date.now() + 60_000 });
		const folder = join(home, ".cache", "jfloor", "approvals", "prod");
		expect(existsSync(join(folder, "old.json"))).toBe(false);
		expect(existsSync(join(folder, "fresh.json"))).toBe(true);
	});

	it("leaves another process's write in progress alone when it prunes", () => {
		const home = newHome();
		const folder = join(home, ".cache", "jfloor", "approvals", "prod");
		mkdirSync(folder, { recursive: true });
		const inFlight = join(folder, ".old.json.0f3c2a1e-9b7d-4c2e-8a1f-6d5e4c3b2a10.tmp");
		writeFileSync(inFlight, "{");
		saveRecord(home, "prod", { ...RECORD, id: "fresh", expiresAtMs: Date.now() + 60_000 });
		expect(existsSync(inFlight)).toBe(true);
	});
});

