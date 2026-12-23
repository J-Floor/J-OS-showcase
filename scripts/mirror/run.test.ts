import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { hashesOfPeople } from "../../apps/web/convex/lib/privateNames.ts";

import { hashKey } from "./denyHash.ts";
import { PLANTED } from "./gate.ts";
import { main } from "./run.ts";
import {
	commitAll,
	git,
	hashedDenylist,
	withoutSecretRule,
} from "./test-helpers.ts";

const NAME = PLANTED.name;
const DENYLIST = [...hashedDenylist(NAME)].join("\n");
const ARGS = ["--dry-run", "--ref", "HEAD"];

let repository: string;
let logs: string[];
let restore: (() => void)[];

beforeEach(() => {
	repository = mkdtempSync(join(tmpdir(), "mirror-run-test-"));
	git(repository, "init", "-q", "-b", "main");
	logs = [];
	const log = spyOn(console, "log").mockImplementation((...parts) => {
		logs.push(parts.join(" "));
	});
	const err = spyOn(console, "error").mockImplementation((...parts) => {
		logs.push(parts.join(" "));
	});
	restore = [
		() => {
			log.mockRestore();
		},
		() => {
			err.mockRestore();
		},
	];
});
afterEach(() => {
	restore.forEach((function_) => {
		function_();
	});
	rmSync(repository, { recursive: true, force: true });
});

/** The exit code of a dry run over one file, with this people file. */
async function runWith(people: string, text: string) {
	commitAll(repository, { "a.txt": text });
	const file = join(repository, ".git", "people.txt");
	writeFileSync(file, people);
	return main([...ARGS, "--repo", repository, "--people-file", file], {
		MIRROR_DENYLIST: DENYLIST,
	});
}

describe("main", () => {
	test("an empty denylist exits 1", async () => {
		commitAll(repository, { "a.txt": "hello\n" });
		const code = await main([...ARGS, "--repo", repository], {
			MIRROR_DENYLIST: "",
		});
		expect(code).toBe(1);
	});

	test("a plaintext denylist exits 1 without echoing it", async () => {
		commitAll(repository, { "a.txt": "hello\n" });
		const code = await main([...ARGS, "--repo", repository], {
			MIRROR_DENYLIST: NAME,
		});
		expect(code).toBe(1);
		expect(logs.join("\n")).toContain("not a truncated hash");
		expect(logs.join("\n")).not.toContain(NAME);
	});

	test("findings exit 1 and print no matched value", async () => {
		commitAll(repository, { "a.txt": `Signed, ${NAME}\n` });
		const code = await main([...ARGS, "--repo", repository], {
			MIRROR_DENYLIST: DENYLIST,
		});
		expect(code).toBe(1);
		expect(logs.join("\n")).toContain("denylist a.txt:1");
		expect(logs.join("\n")).not.toContain(NAME);
	});

	test("a denylisted path is redacted in every finding of that file", async () => {
		commitAll(repository, { [`${NAME}.txt`]: `${PLANTED.email}\n` });
		const code = await main([...ARGS, "--repo", repository], {
			MIRROR_DENYLIST: DENYLIST,
		});
		expect(code).toBe(1);
		const output = logs.join("\n");
		expect(output).toContain("denylist <path redacted>:0");
		expect(output).toContain("email <path redacted>:1");
		expect(output.toLowerCase()).not.toContain(NAME.toLowerCase());
	});

	describe("with a people file", () => {
		test("someone in it is a finding", async () => {
			const people = await hashesOfPeople([
				{
					email: "zoe@example.com",
					firstName: "Zoë",
					lastName: "Livelist",
				},
			]);
			const code = await runWith(people.join("\n"), "by Zoe Livelist\n");
			expect(code).toBe(1);
			expect(logs.join("\n")).toContain("denylist a.txt:1");
		});

		test("the hand-typed list still counts", async () => {
			const code = await runWith(hashKey("name", "zoe livelist"), NAME);
			expect(code).toBe(1);
			expect(logs.join("\n")).toContain("denylist a.txt:1");
		});

		test("a surname on the skip list is no finding", async () => {
			const code = await runWith(
				[
					hashKey("name", "johnson"),
					hashKey("name", "zoe johnson"),
				].join("\n"),
				"Johnson\n"
			);
			expect(code).toBe(0);
		});

		test.each([[""], ["<html>not found</html>"]])(
			"a list that is %j publishes nothing",
			async (people) => {
				expect(await runWith(people, "hello\n")).toBe(1);
			}
		);
	});

	test("a self-test miss names the layer", async () => {
		commitAll(repository, { "a.txt": "hello\n" });
		const code = await main(
			[...ARGS, "--repo", repository],
			{ MIRROR_DENYLIST: DENYLIST },
			{ config: withoutSecretRule(repository) }
		);
		expect(code).toBe(1);
		expect(logs.join("\n")).toContain("Self-test missed: secret");
	});

	test("a dry run without a token on a clean repo exits 0 and skips publish", async () => {
		commitAll(repository, { "a.txt": "hello\n" });
		const code = await main([...ARGS, "--repo", repository], {
			MIRROR_DENYLIST: DENYLIST,
		});
		expect(code).toBe(0);
		expect(logs.join("\n")).toContain("publish skipped");
		expect(logs.join("\n")).not.toContain("Pushed");
	});

	test("a real run without a token exits 1", async () => {
		commitAll(repository, { "a.txt": "hello\n" });
		const code = await main(["--ref", "HEAD", "--repo", repository], {
			MIRROR_DENYLIST: DENYLIST,
		});
		expect(code).toBe(1);
	});

	test.each([["--denylist-file"], ["--people-file"], ["--ref"], ["--repo"]])(
		"%s without a value exits 1 instead of falling back",
		async (flag) => {
			commitAll(repository, { "a.txt": "hello\n" });
			const code = await main(["--dry-run", "--repo", repository, flag], {
				MIRROR_DENYLIST: DENYLIST,
			});
			expect(code).toBe(1);
			expect(logs.join("\n")).toContain(`${flag} needs a value`);
		}
	);
});
