import { mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { saveRecord, type ApprovalRecord } from "./approvalRecord.ts";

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
		const saved = saveRecord(home, { ...RECORD, id: "../escape" });
		expect(saved.isErr()).toBe(true);
		expect(() => statSync(join(home, ".cache", "jfloor", "approvals"))).toThrow();
	});

	it("sets the approvals folder to 0700 even when an earlier run left it open", () => {
		const home = newHome();
		const folder = join(home, ".cache", "jfloor", "approvals");
		mkdirSync(folder, { recursive: true, mode: 0o755 });
		saveRecord(home, RECORD);
		expect(statSync(folder).mode & 0o777).toBe(0o700);
	});

	it("replaces a symlink at the record path rather than writing through it", () => {
		const home = newHome();
		const folder = join(home, ".cache", "jfloor", "approvals");
		mkdirSync(folder, { recursive: true });
		const outside = join(home, "outside.txt");
		writeFileSync(outside, "untouched");
		symlinkSync(outside, join(folder, "a1.json"));
		const saved = saveRecord(home, RECORD);
		expect(saved.isOk()).toBe(true);
		expect(readFileSync(outside, "utf8")).toBe("untouched");
		expect(statSync(join(folder, "a1.json")).mode & 0o777).toBe(0o600);
	});
});
