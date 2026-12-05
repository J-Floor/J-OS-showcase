import { readFileSync } from "node:fs";
import { join } from "node:path";

import { err, ok, Result } from "neverthrow";

import { attempt } from "../result.ts";
import { compareCodeUnits } from "../sort.ts";

import {
  MAX_RAW_SPAN,
  nameForms,
  nameHash,
  nameKey,
  RAW_DELIMITERS,
  rawEntryHashes,
  storedEmailHashes,
} from "./denyHash.ts";
import { isShapeCovered } from "./gate.ts";

const MIN_NAME_WORDS = 2;
const SKIP_FILE = join(import.meta.dir, "denylist-skip.txt");
/** GitHub Actions caps one secret at 48 KB. */
export const MAX_SECRET_BYTES = 49_152;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function linesOf(path: string): Result<string[], Error> {
  return attempt(() => readFileSync(path, "utf8").split(/\r?\n/));
}

function rowsOf(path: string): Result<Record<string, unknown>[], Error> {
  return linesOf(path).andThen((lines) =>
    attempt(() =>
      lines
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line) as Record<string, unknown>),
    ),
  );
}

function isFullName(value: string): boolean {
  return value.split(/\s+/).length >= MIN_NAME_WORDS;
}

export function readSkipList(path = SKIP_FILE): Result<Set<string>, Error> {
  return linesOf(path).map(
    (lines) =>
      new Set(
        lines
          .map((line) => line.trim())
          .filter((line) => line !== "" && !line.startsWith("#"))
          .map((line) => nameKey(line)),
      ),
  );
}

function delimiterCount(line: string): number {
  let count = 0;
  for (const char of line) if (RAW_DELIMITERS.has(char)) count += 1;
  return count;
}

function rawLineError(index: number, reason: string): Error {
  return new Error(`Raw line ${index + 1} ${reason}`);
}

export type RawResult = { hashes: string[]; skipped: number };

/** Why a raw line cannot go into the denylist, or undefined when it can. */
function rawLineProblem(line: string): string | undefined {
  if (line !== line.trim()) return "has leading or trailing whitespace.";
  if (delimiterCount(line) >= MAX_RAW_SPAN) {
    return `has ${MAX_RAW_SPAN} or more delimiters, so it only matches standing alone.`;
  }
  return undefined;
}

/**
 * Hashes of hand-typed secrets, one per line. A line a shape layer already
 * catches (IP, MAC, phone, ID, email, deployment or capability URL) is skipped, so
 * the secret holds only what nothing else can find. Fails, naming the line
 * number only, on a line the gate could not match whole.
 */
export function rawHashes(lines: string[]): Result<RawResult, Error> {
  let skipped = 0;
  const hashes: string[] = [];
  for (const [index, line] of lines.entries()) {
    if (line.trim() === "") continue;
    const problem = rawLineProblem(line);
    if (problem !== undefined) return err(rawLineError(index, problem));
    if (isShapeCovered(line)) {
      skipped += 1;
      continue;
    }
    const lineHashes = rawEntryHashes(line);
    if (lineHashes.length === 0) {
      return err(
        rawLineError(
          index,
          "can never match: it has whitespace or quotes and no name or email form.",
        ),
      );
    }
    hashes.push(...lineHashes);
  }
  return ok({ hashes, skipped });
}

function hasIdentity(row: Record<string, unknown>): boolean {
  return ["email", "name", "firstName", "lastName"].some(
    (field) => text(row[field]) !== "",
  );
}

export type Denylist = { list: string[]; skippedRaw: number };

/** The hashes one export row adds: its emails and its full-name forms. */
function rowHashes(row: Record<string, unknown>, skip: Set<string>): string[] {
  const email = text(row.email);
  const names = [
    text(row.name),
    `${text(row.firstName)} ${text(row.lastName)}`.trim(),
  ].filter((name) => isFullName(name));
  const nameHashes = names
    .flatMap((name) => nameForms(name))
    .filter((form) => !skip.has(nameKey(form)))
    .map((form) => nameHash(form))
    .filter((hash) => hash !== undefined);
  return [...(email === "" ? [] : storedEmailHashes(email)), ...nameHashes];
}

/** Adds the hashes of one export's rows; fails on rows without any identity field. */
function addExport(
  path: string,
  rows: Record<string, unknown>[],
  skip: Set<string>,
  hashes: Set<string>,
): Result<void, Error> {
  if (rows.length > 0 && !rows.some((row) => hasIdentity(row))) {
    return err(
      new Error(
        `${path} has ${rows.length} rows but none with an email or name field.`,
      ),
    );
  }
  for (const row of rows) {
    for (const hash of rowHashes(row, skip)) hashes.add(hash);
  }
  return ok(undefined);
}

/**
 * Name and email hashes from the people exports, plus the raw lines no shape
 * layer catches. Fails when a non-empty export has no row with a name or
 * email (a renamed field), or when the result is empty.
 */
export function buildDenylist(
  paths: string[],
  skip?: Set<string>,
  raw: string[] = [],
): Result<Denylist, Error> {
  const skipList = skip === undefined ? readSkipList() : ok(skip);
  return Result.combine([skipList, rawHashes(raw)]).andThen(
    ([skipped, { hashes: rawList, skipped: skippedRaw }]) => {
      const hashes = new Set<string>(rawList);
      for (const path of paths) {
        const added = rowsOf(path).andThen((rows) =>
          addExport(path, rows, skipped, hashes),
        );
        if (added.isErr()) return err(added.error);
      }
      return hashes.size === 0
        ? err(new Error("The denylist would be empty."))
        : ok({ list: [...hashes].sort(compareCodeUnits), skippedRaw });
    },
  );
}

/** Byte size of the secret; fails when GitHub would refuse it. */
export function checkSecretSize(output: string): Result<number, Error> {
  const bytes = Buffer.byteLength(output, "utf8");
  return bytes > MAX_SECRET_BYTES
    ? err(
        new Error(
          `The denylist is ${bytes} bytes, over the ${MAX_SECRET_BYTES}-byte GitHub secret limit.`,
        ),
      )
    : ok(bytes);
}

type Inputs = { paths: string[]; raw: string[] };

function parseArgs(argv: string[]): Result<Inputs, Error> {
  const paths: string[] = [];
  const raw: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] !== "--raw") {
      paths.push(argv[index]);
      continue;
    }
    index += 1;
    const file = argv[index] ?? "";
    if (file === "") return err(new Error("--raw needs a file"));
    const lines = linesOf(file);
    if (lines.isErr()) return err(lines.error);
    raw.push(...lines.value);
  }
  return ok({ paths, raw });
}

/** The secret's text, with its size and skip notes on stderr. */
function build({ paths, raw }: Inputs): Result<string, Error> {
  return buildDenylist(paths, undefined, raw).andThen(
    ({ list, skippedRaw }) => {
      if (skippedRaw > 0) {
        console.error(
          `skipped ${skippedRaw} raw entries already covered by shape rules`,
        );
      }
      const output = `${list.join("\n")}\n`;
      return checkSecretSize(output).map((bytes) => {
        console.error(`${list.length} entries, ${bytes} bytes`);
        return output;
      });
    },
  );
}

if (import.meta.main) {
  const inputs = parseArgs(process.argv.slice(2));
  if (
    inputs.isOk() &&
    inputs.value.paths.length === 0 &&
    inputs.value.raw.length === 0
  ) {
    console.error("usage: build-denylist.ts <file.jsonl>... [--raw <file>]");
    process.exitCode = 1;
  } else {
    inputs
      .andThen((parsed) => build(parsed))
      .match(
        (output) => {
          process.stdout.write(output);
        },
        (error) => {
          console.error(error.message);
          process.exitCode = 1;
        },
      );
  }
}
