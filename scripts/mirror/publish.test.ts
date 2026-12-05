import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { actionsDisabled, publish, type PublishOptions } from "./publish.ts";
import { failed, git, unwrapped } from "./test-helpers.ts";

let root: string;
let bare: string;
let tree: string;
let workN = 0;

function put(relativePath: string, content: string) {
  const path = join(tree, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function options(over: Partial<PublishOptions> = {}): PublishOptions {
  workN += 1;
  const workDirectory = join(root, `work-${workN}`);
  mkdirSync(workDirectory);
  return {
    tree,
    remote: bare,
    workDir: workDirectory,
    dryRun: false,
    now: new Date("2026-10-08T23:59:59Z"),
    actionsDisabled: () => Promise.resolve(true),
    ...over,
  };
}

function bareHead(): string | null {
  const result = Bun.spawnSync([
    "git",
    "-C",
    bare,
    "rev-parse",
    "--verify",
    "main",
  ]);
  return result.exitCode === 0 ? result.stdout.toString().trim() : null;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mirror-publish-"));
  bare = join(root, "remote.git");
  tree = join(root, "tree");
  mkdirSync(tree);
  Bun.spawnSync(["git", "init", "--bare", "--initial-branch=main", bare]);
  put("a.txt", "alpha\n");
  put("sub/b.txt", "bravo\n");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("publish", () => {
  test("first live run creates one commit equal to the tree", async () => {
    const result = await unwrapped(publish(options()));
    expect(result.pushed).toBe(true);
    expect(result.changed).toBe(true);
    expect(result.files).toBe(2);
    expect(result.diffStat).toBe("empty repository");
    expect(git(bare, "rev-list", "--count", "main")).toBe("1");
    expect(
      git(bare, "ls-tree", "-r", "--name-only", "main").split("\n"),
    ).toEqual(["a.txt", "sub/b.txt"]);
    expect(git(bare, "log", "-1", "--format=%an|%ae|%cn|%ce|%s", "main")).toBe(
      "J-OS mirror|mirror@thejfloor.com|J-OS mirror|mirror@thejfloor.com|Sync from main, 2026-10-08",
    );
    expect(git(bare, "show", "main:sub/b.txt")).toBe("bravo");
  });

  test("an unchanged tree changes nothing", async () => {
    await unwrapped(publish(options()));
    const head = bareHead();
    const result = await unwrapped(publish(options()));
    expect(result.changed).toBe(false);
    expect(result.pushed).toBe(false);
    expect(bareHead()).toBe(head);
  });

  test("dry run leaves the remote untouched", async () => {
    const result = await unwrapped(publish(options({ dryRun: true })));
    expect(result.changed).toBe(true);
    expect(result.pushed).toBe(false);
    expect(bareHead()).toBeNull();
  });

  test("refuses before cloning when actions are not confirmed disabled", async () => {
    const refused = options({ actionsDisabled: () => Promise.resolve(false) });
    const error = await failed(publish(refused));
    expect(error.message).toMatch(/Actions/);
    expect(bareHead()).toBeNull();
    expect(existsSync(join(refused.workDir, ".git"))).toBe(false);
  });

  test("deleted files disappear from the next commit", async () => {
    await unwrapped(publish(options()));
    rmSync(join(tree, "sub"), { recursive: true });
    put("a.txt", "alpha two\n");
    const result = await unwrapped(
      publish(options({ now: new Date("2026-10-09T00:00:00Z") })),
    );
    expect(result.pushed).toBe(true);
    expect(result.diffStat).toContain("sub/b.txt");
    expect(git(bare, "ls-tree", "-r", "--name-only", "main")).toBe("a.txt");
    expect(git(bare, "rev-list", "--count", "main")).toBe("2");
    expect(git(bare, "log", "-1", "--format=%s", "main")).toBe(
      "Sync from main, 2026-10-09",
    );
  });

  test("a git failure fails without leaking the remote", async () => {
    const missing = join(root, "missing.git");
    const error = await failed(publish(options({ remote: missing })));
    expect(error).toBeInstanceOf(Error);
    expect(error.message).not.toContain(missing);
  });
});

function reply(status: number, body: unknown): typeof fetch {
  return (() =>
    Promise.resolve(
      new Response(JSON.stringify(body), { status }),
    )) as unknown as typeof fetch;
}

describe("actionsDisabled", () => {
  test("true only for 200 with enabled false", async () => {
    const isDisabled = actionsDisabled(
      "o/r",
      "t",
      reply(200, { enabled: false }),
    );
    expect(await isDisabled()).toBe(true);
  });

  test("false when enabled", async () => {
    const isDisabled = actionsDisabled(
      "o/r",
      "t",
      reply(200, { enabled: true }),
    );
    expect(await isDisabled()).toBe(false);
  });

  test("false on 404", async () => {
    expect(await actionsDisabled("o/r", "t", reply(404, {}))()).toBe(false);
  });

  test("false on network error", async () => {
    const failing = (() =>
      Promise.reject(new Error("offline"))) as unknown as typeof fetch;
    expect(await actionsDisabled("o/r", "t", failing)()).toBe(false);
  });

  test("sends bearer token to the permissions endpoint", async () => {
    let seen: { url: string; auth: string | null } | undefined;
    const spy = ((url: string, init: RequestInit) => {
      seen = { url, auth: new Headers(init.headers).get("Authorization") };
      return Promise.resolve(
        new Response(JSON.stringify({ enabled: false }), { status: 200 }),
      );
    }) as unknown as typeof fetch;
    await actionsDisabled("o/r", "tok", spy)();
    expect(seen).toEqual({
      url: "https://api.github.com/repos/o/r/actions/permissions",
      auth: "Bearer tok",
    });
  });
});
