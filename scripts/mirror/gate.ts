/* eslint-disable max-lines -- one gate: its layers, its self-test and the gitleaks run it checks with */
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

import {
  err,
  errAsync,
  ok,
  okAsync,
  Result,
  type ResultAsync,
} from "neverthrow";

import { attempt, settle, withTemporaryDirectory } from "../result.ts";

import {
  ALLOWED_IPV4,
  ALLOWED_NAMES,
  ALLOWED_IPV6,
  ALLOWED_MAC_PREFIXES,
  ALLOWED_URLS,
  BINARIES,
  DENIED_URL_HOSTS,
  type DeniedUrlHost,
  EMAIL_ADDRESSES,
  EMAIL_DOMAINS,
  IGNORE_PATHS,
} from "./allow.ts";
import {
  digitsOf,
  EMAIL,
  emailHash,
  emailKey,
  hashKey,
  hashTagged,
  isHash,
  MAX_NAME_WORDS,
  MAX_RAW_SPAN,
  MIN_NAME_KEY_LENGTH,
  MIN_RAW_KEY_LENGTH,
  nameFormHashes,
  nameHash,
  nameKey,
  RAW_DELIMITERS,
  rawKey,
  tag,
} from "./denyHash.ts";

type Layer =
  | "denylist"
  | "email"
  | "ipv4"
  | "ipv6"
  | "mac"
  | "phone"
  | "convex-id"
  | "deployment"
  | "url"
  | "numeric-id"
  | "file"
  | "gitleaks"
  | "self-test";
export type Finding = { layer: Layer; file: string; line: number };
export type GateOptions = {
  denylist: Set<string>;
  allowedNames?: readonly string[];
  gitleaks: (directory: string) => ResultAsync<Finding[], Error>;
};

const BINARY_SNIFF_BYTES = 8000;
const MAX_OCTET = 255;
const IPV4_BITS = 32;
const IPV6_BITS = 128n;
const HEXTETS = 8;
const MIN_PREFIX_HEXTETS = 4;
const HEXTET_BITS = 16n;
const GLOBAL_UNICAST_SHIFT = 125n;
const MIN_PHONE_DIGITS = 8;
const MAX_PHONE_DIGITS = 15;
const PLACEHOLDER_ZERO_DIGITS = 7;
const MIN_BLOB_LENGTH = 24;
const TIMESTAMP_SECONDS_DIGITS = 10;
const TIMESTAMP_MS_DIGITS = 13;
const MS_PER_SECOND = 1000;
/** 2000-01-01 and 2100-01-01, UTC. */
const EARLIEST_TIMESTAMP_MS = 946_684_800_000;
const LATEST_TIMESTAMP_MS = 4_102_444_800_000;
const IPV4_OCTETS = 4;
/** The top three bits, 001, of every global unicast IPv6 address. */
const GLOBAL_UNICAST_PREFIX = 1n;
const BINARY_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "ico",
  "pdf",
  "woff",
  "woff2",
  "ttf",
  "otf",
  "zip",
  "gz",
]);
const FORBIDDEN_NAMES = new Set([
  ".env",
  ".dev.vars",
  ".npmrc",
  "credentials.json",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  ".gitleaks.toml",
  ".gitleaksignore",
  ".gitleaksbaseline",
]);
const FORBIDDEN_EXTENSIONS = [".pem", ".key", ".p12", ".pfx"];
const GITLEAKS_ALLOW = ["gitleaks", "allow"].join(":");
const GITLEAKS_CONFIG = join(import.meta.dir, "gitleaks.toml");
const APPROVED_BINARIES = new Map(
  BINARIES.map((binary) => [binary.path, binary.sha256]),
);
const IGNORE_GLOBS = IGNORE_PATHS.map((pattern) => new Bun.Glob(pattern));

const IPV4 =
  /(?<!\d)(?<!\d\.)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?!\d)(?!\.\d)/g;
const IPV6 =
  // eslint-disable-next-line sonarjs/regex-complexity -- a leak-gate pattern: changing it changes what the gate finds
  /(?<![0-9a-f:])[0-9a-f]{1,4}(?:(?::[0-9a-f]{1,4}){2,7}|(?::[0-9a-f]{1,4}){0,6}::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5})?)(?![0-9a-f:])/gi;
const NOT_AFTER_HEX = String.raw`(?<!(?<!%[0-9a-f])[0-9a-f])`;
const MAC_SEPARATED = new RegExp(
  String.raw`(?<!%)(?<!::)(?<!(?<![0-9a-z])[0-9a-f]{1,4}(?::|-|%3A|%253A))${NOT_AFTER_HEX}[0-9a-f]{2}(:|-|%3A|%253A)(?:[0-9a-f]{2}\1){4}[0-9a-f]{2}(?![0-9a-f])(?!\1[0-9a-f]{2}(?![0-9a-z]))`,
  "gi",
);
const MAC_DOTTED = new RegExp(
  String.raw`${NOT_AFTER_HEX}(?<![0-9a-f]\.)[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}(?!\.?[0-9a-f])`,
  "gi",
);
const MAC_SEPARATORS = /%253a|%3a|[:.-]/g;
const ZERO_MAC = "00:00:00:00:00:00";
const BROADCAST_MAC = "ff:ff:ff:ff:ff:ff";
const PHONE = new RegExp(
  String.raw`(?<![A-Za-z0-9])\+\d(?:[ -]{0,2}\d){${MIN_PHONE_DIGITS - 1},${MAX_PHONE_DIGITS - 1}}`,
  "g",
);
const FICTIONAL_NANP = /^155501\d\d$/;
const CONVEX_ID = /\b[0-9a-z]{32}\b/g;
const DEPLOYMENT_NAME = String.raw`[a-z]+-[a-z]+-\d{3}`;
const DEPLOYMENT_URL = new RegExp(
  String.raw`\b${DEPLOYMENT_NAME}(?:\.[a-z0-9-]+)*\.convex\.[a-z]+\b`,
);
const DEPLOYMENT_VAR = new RegExp(
  String.raw`(?:\bCONVEX_DEPLOYMENT|[A-Z0-9_]*CONVEX_[A-Z0-9_]*URL)\b[^=:]*[=:]\s*["'\`]?(?:https?:\/\/|[a-z]+:)?${DEPLOYMENT_NAME}\b`,
);
const URL_HOST =
  // eslint-disable-next-line sonarjs/regex-complexity -- a leak-gate pattern: changing it changes what the gate finds
  /(?:(?<=\/\/)|(?<![\w.@/-]))((?:[a-z0-9-]+\.)+[a-z]{2,})(?![a-z0-9-])(?::\d+)?(\/[^\s"'`<>()[\]{}\\]*)?/gi;
const NUMERIC_ID = /(?<![\w.])\d{9,13}(?!\w|\.\d)/g;
const BLOB_CHAR = /[A-Za-z0-9+=]/;
const ANY_PATH = /^\/./;
const RAW_RUN_SPLIT = /[\s"'`]+/;
// eslint-disable-next-line sonarjs/super-linear-regex -- a leak-gate pattern: changing it changes what the gate finds; runs are short
const RAW_EDGE = /^[()[\]{}<>,;:.]+|[()[\]{}<>,;:.]+$/g;

/**
 * One truncated SHA-256 hash (HASH_HEX_LENGTH lowercase hex characters) per
 * line; blank lines are dropped. Fails on anything else or an empty list.
 */
export function parseDenylist(
  raw: string | undefined,
): Result<Set<string>, Error> {
  const lines = (raw ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (lines.length === 0) return err(new Error("The denylist is empty."));
  if (!lines.every((line) => isHash(line))) {
    return err(
      new Error("The denylist has a line that is not a truncated hash."),
    );
  }
  return ok(new Set(lines));
}

function nameCandidates(text: string, out: Set<string>): void {
  const key = nameKey(text);
  if (key === "") return;
  const words = key.split(" ");
  for (let index = 0; index < words.length; index++) {
    let window = "";
    for (
      let offset = 0;
      offset < MAX_NAME_WORDS && index + offset < words.length;
      offset++
    ) {
      window =
        offset === 0 ? words[index] : `${window} ${words[index + offset]}`;
      if (window.length >= MIN_NAME_KEY_LENGTH) out.add(tag("name", window));
    }
  }
}

function addRaw(value: string, out: Set<string>): void {
  if (value.length >= MIN_RAW_KEY_LENGTH) out.add(tag("raw", value));
  const stripped = value.replaceAll(RAW_EDGE, "");
  if (stripped !== value && stripped.length >= MIN_RAW_KEY_LENGTH) {
    out.add(tag("raw", stripped));
  }
}

function rawCandidates(run: string, out: Set<string>): void {
  if (run.length < MIN_RAW_KEY_LENGTH) return;
  addRaw(run, out);
  const starts = [0];
  const ends: number[] = [];
  for (let index = 0; index < run.length; index++) {
    if (!RAW_DELIMITERS.has(run[index])) continue;
    ends.push(index);
    starts.push(index + 1);
  }
  ends.push(run.length);
  starts.forEach((from, first) => {
    for (
      let last = first;
      last < ends.length && last - first < MAX_RAW_SPAN;
      last++
    ) {
      if (ends[last] - from >= MIN_RAW_KEY_LENGTH) {
        addRaw(run.slice(from, ends[last]), out);
      }
    }
  });
}

/** Every `kind:key` a text could match: name windows, emails and raw tokens. */
function candidatesOf(text: string): Set<string> {
  const out = new Set<string>();
  nameCandidates(text, out);
  if (text.includes("@")) {
    for (const [address] of text.matchAll(EMAIL))
      out.add(tag("email", emailKey(address)));
  }
  for (const run of text.split(RAW_RUN_SPLIT)) rawCandidates(rawKey(run), out);
  return out;
}

type DenyCheck = (text: string) => boolean;

/**
 * True when any candidate of a text hashes into the denylist. Repeated lines
 * and candidates already known to be clean are not hashed again.
 */
function denyCheck(denylist: Set<string>): DenyCheck {
  const lines = new Map<string, boolean>();
  const hashed = new Set<string>();
  function isDeniedCandidate(tagged: string) {
    if (hashed.has(tagged)) return false;
    if (denylist.has(hashTagged(tagged))) return true;
    hashed.add(tagged);
    return false;
  }
  return (text) => {
    let verdict = lines.get(text);
    if (verdict === undefined) {
      verdict = [...candidatesOf(text)].some((tagged) =>
        isDeniedCandidate(tagged),
      );
      lines.set(text, verdict);
    }
    return verdict;
  };
}

type Entry = { path: string; full: string; symlink: boolean };

function toPosix(path: string): string {
  return path.split(sep).join("/");
}

function walk(directory: string, base = directory): Result<Entry[], Error> {
  return attempt(() => readdirSync(directory)).andThen((names) =>
    Result.combine(
      names.map((name) => {
        const full = join(directory, name);
        return attempt(() => lstatSync(full)).andThen(
          (stat): Result<Entry[], Error> => {
            if (stat.isDirectory()) return walk(full, base);
            const path = toPosix(relative(base, full));
            return ok([{ path, full, symlink: stat.isSymbolicLink() }]);
          },
        );
      }),
    ).map((entries) => entries.flat()),
  );
}

function isForbiddenFile(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (FORBIDDEN_NAMES.has(name)) return true;
  if (name.startsWith(".env.") && name !== ".env.example") return true;
  return FORBIDDEN_EXTENSIONS.some((extension) => name.endsWith(extension));
}

function isBinary(path: string, content: Buffer): boolean {
  const dot = path.lastIndexOf(".");
  const extension = dot === -1 ? "" : path.slice(dot + 1).toLowerCase();
  return (
    BINARY_EXTENSIONS.has(extension) ||
    content.subarray(0, BINARY_SNIFF_BYTES).includes(0)
  );
}

function isApprovedBinary(path: string, content: Buffer): boolean {
  const sha256 = createHash("sha256").update(content).digest("hex");
  return APPROVED_BINARIES.get(path) === sha256;
}

function isIgnored(path: string): boolean {
  return IGNORE_GLOBS.some((glob) => glob.match(path));
}

function isAllowedEmail(address: string, domain: string): boolean {
  if (EMAIL_ADDRESSES.includes(address.toLowerCase())) return true;
  const labels = domain.toLowerCase().split(".");
  return labels.some((_, index) =>
    EMAIL_DOMAINS.includes(labels.slice(index).join(".")),
  );
}

function ipv4ToInt(octets: number[]): number {
  return octets.reduce(
    (accumulator, octet) => accumulator * (MAX_OCTET + 1) + octet,
    0,
  );
}

function ipv4Mask(bits: number): number {
  return bits === 0 ? 0 : (~0 << (IPV4_BITS - bits)) >>> 0;
}

const IPV4_RANGES = ALLOWED_IPV4.map((cidr) => {
  const [address, bits] = cidr.split("/");
  const mask = ipv4Mask(Number(bits));
  return {
    base: (ipv4ToInt(address.split(".").map(Number)) & mask) >>> 0,
    mask,
  };
});

function isAllowedIpv4(octets: number[]): boolean {
  const value = ipv4ToInt(octets);
  if (IPV4_RANGES.some(({ base, mask }) => (value & mask) >>> 0 === base)) {
    return true;
  }
  const [, second, third, fourth] = octets;
  return second === 0 && third === 0 && fourth === 0;
}

function ipv6ToBigInt(text: string): bigint | undefined {
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const head = halves[0] === "" ? [] : halves[0].split(":");
  const tail =
    halves.length === 1 || halves[1] === "" ? [] : halves[1].split(":");
  const missing = HEXTETS - head.length - tail.length;
  const isCompressed = halves.length === 2;
  if (isCompressed ? missing < 1 : missing !== 0) return undefined;
  const zeros = Array.from({ length: isCompressed ? missing : 0 }, () => "0");
  const groups = [...head, ...zeros, ...tail];
  return groups.every((group) => /^[0-9a-f]{1,4}$/i.test(group))
    ? groups.reduce(
        (accumulator, group) =>
          (accumulator << HEXTET_BITS) | BigInt(parseInt(group, 16)),
        BigInt(0),
      )
    : undefined;
}

const IPV6_RANGES = ALLOWED_IPV6.map((cidr) => {
  const [address, bits] = cidr.split("/");
  const shift = IPV6_BITS - BigInt(bits);
  return { prefix: ipv6ToBigInt(address)! >> shift, shift };
});

/** A bare prefix such as a `/64` written as its first 4–7 hextets, zero-filled. */
function ipv6PrefixToBigInt(text: string): bigint | undefined {
  if (text.includes("::")) return undefined;
  const groups = text.split(":");
  if (groups.length < MIN_PREFIX_HEXTETS || groups.length >= HEXTETS) {
    return undefined;
  }
  const zeros = Array.from({ length: HEXTETS - groups.length }, () => "0");
  return ipv6ToBigInt([...groups, ...zeros].join(":"));
}

function isGlobalIpv6(text: string): boolean {
  const value = ipv6ToBigInt(text) ?? ipv6PrefixToBigInt(text);
  return (
    value !== undefined &&
    value >> GLOBAL_UNICAST_SHIFT === GLOBAL_UNICAST_PREFIX &&
    !IPV6_RANGES.some(({ prefix, shift }) => value >> shift === prefix)
  );
}

function hasEmail(line: string): boolean {
  return (
    line.includes("@") &&
    [...line.matchAll(EMAIL)].some(
      ([address, domain]) => !isAllowedEmail(address, domain),
    )
  );
}

function hasPublicIpv4(line: string): boolean {
  return [...line.matchAll(IPV4)].some((match) => {
    const octets = match.slice(1, IPV4_OCTETS + 1).map(Number);
    return !octets.some((octet) => octet > MAX_OCTET) && !isAllowedIpv4(octets);
  });
}

function hasGlobalIpv6(line: string): boolean {
  return [...line.matchAll(IPV6)].some(([address]) => isGlobalIpv6(address));
}

function normalizeMac(text: string): string {
  const hex = text.toLowerCase().replaceAll(MAC_SEPARATORS, "");
  return hex.match(/../g)!.join(":");
}

function isAllowedMac(mac: string): boolean {
  return (
    mac === ZERO_MAC ||
    mac === BROADCAST_MAC ||
    ALLOWED_MAC_PREFIXES.some((prefix) => mac.startsWith(`${prefix}:`))
  );
}

function hasRealMac(line: string): boolean {
  return [...line.matchAll(MAC_SEPARATED), ...line.matchAll(MAC_DOTTED)].some(
    ([mac]) => !isAllowedMac(normalizeMac(mac)),
  );
}

function isPlaceholderPhone(digits: string): boolean {
  return (
    FICTIONAL_NANP.test(digits) ||
    /^0+$/.test(digits.slice(-PLACEHOLDER_ZERO_DIGITS))
  );
}

function hasPhone(line: string): boolean {
  return [...line.matchAll(PHONE)].some(
    ([phone]) => !isPlaceholderPhone(digitsOf(phone)),
  );
}

function hasConvexId(line: string): boolean {
  return [...line.matchAll(CONVEX_ID)].some(
    ([id]) => /[a-z]/.test(id) && /\d/.test(id),
  );
}

function hasDeployment(line: string): boolean {
  return DEPLOYMENT_URL.test(line) || DEPLOYMENT_VAR.test(line);
}

function hostMatches(rule: string, host: string): boolean {
  return rule.startsWith("*.") ? host.endsWith(rule.slice(1)) : host === rule;
}

function isDeniedUrl(rule: DeniedUrlHost, host: string, path: string): boolean {
  if (!hostMatches(rule.host, host) || !(rule.path ?? ANY_PATH).test(path))
    return false;
  if (rule.placeholderPhonePath) {
    return !isPlaceholderPhone(digitsOf(path.split("/")[1] ?? ""));
  }
  return true;
}

function hasCapabilityUrl(line: string): boolean {
  return [...line.matchAll(URL_HOST)].some((match) => {
    const host = match[1].toLowerCase();
    // The path group is optional: undefined when the URL has no path.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- see above
    const path = match[2] ?? "";
    return (
      !ALLOWED_URLS.some(
        (url) => url.replace(/^https?:\/\//, "") === `${host}${path}`,
      ) && DENIED_URL_HOSTS.some((rule) => isDeniedUrl(rule, host, path))
    );
  });
}

function isTimestamp(digits: string): boolean {
  const value = Number(digits);
  const isMilliseconds = digits.length === TIMESTAMP_MS_DIGITS;
  if (!isMilliseconds && digits.length !== TIMESTAMP_SECONDS_DIGITS) {
    return false;
  }
  const ms = isMilliseconds ? value : value * MS_PER_SECOND;
  return ms >= EARLIEST_TIMESTAMP_MS && ms < LATEST_TIMESTAMP_MS;
}

function blobLength(line: string, start: number, end: number): number {
  let left = start;
  let right = end;
  while (left > 0 && BLOB_CHAR.test(line[left - 1])) left -= 1;
  while (right < line.length && BLOB_CHAR.test(line[right])) right += 1;
  return right - left;
}

function hasNumericId(line: string): boolean {
  return [...line.matchAll(NUMERIC_ID)].some((match) => {
    const start = match.index;
    const [digits] = match;
    return (
      blobLength(line, start, start + digits.length) < MIN_BLOB_LENGTH &&
      !isTimestamp(digits)
    );
  });
}

function compare(left: Finding, right: Finding): number {
  if (left.file !== right.file) return left.file < right.file ? -1 : 1;
  if (left.line !== right.line) return left.line - right.line;
  if (left.layer === right.layer) return 0;
  return left.layer < right.layer ? -1 : 1;
}

type ShapeCheck = {
  layer: Layer;
  isFound: (text: string) => boolean;
  /** Skipped on ignored paths (generated code, lockfiles). */
  isSkippedOnIgnoredPaths: boolean;
};

/** The shape layers, in the order their findings are listed. */
const SHAPE_CHECKS: readonly ShapeCheck[] = [
  { layer: "email", isFound: hasEmail, isSkippedOnIgnoredPaths: false },
  { layer: "ipv4", isFound: hasPublicIpv4, isSkippedOnIgnoredPaths: false },
  { layer: "ipv6", isFound: hasGlobalIpv6, isSkippedOnIgnoredPaths: false },
  { layer: "mac", isFound: hasRealMac, isSkippedOnIgnoredPaths: false },
  { layer: "phone", isFound: hasPhone, isSkippedOnIgnoredPaths: false },
  { layer: "convex-id", isFound: hasConvexId, isSkippedOnIgnoredPaths: true },
  {
    layer: "deployment",
    isFound: hasDeployment,
    isSkippedOnIgnoredPaths: true,
  },
  { layer: "url", isFound: hasCapabilityUrl, isSkippedOnIgnoredPaths: false },
  {
    layer: "numeric-id",
    isFound: hasNumericId,
    isSkippedOnIgnoredPaths: true,
  },
];

/** The shape layers a line trips; ignored paths skip the ID and deployment layers. */
function shapeLayers(text: string, isIgnoredPath = false): Layer[] {
  return SHAPE_CHECKS.filter(
    (check) =>
      !(isIgnoredPath && check.isSkippedOnIgnoredPaths) && check.isFound(text),
  ).map((check) => check.layer);
}

/** True when a shape layer already catches this text, so the denylist need not hold it. */
export function isShapeCovered(text: string): boolean {
  return shapeLayers(text).length > 0;
}

function scanContent(
  entry: Entry,
  content: Buffer,
  isDenied: DenyCheck,
): Finding[] {
  const findings: Finding[] = [];
  function add(layer: Layer, line: number) {
    findings.push({ layer, file: entry.path, line });
  }
  if (isBinary(entry.path, content)) {
    if (!isApprovedBinary(entry.path, content)) add("file", 0);
    return findings;
  }
  const isIgnoredPath = isIgnored(entry.path);
  content
    .toString("utf8")
    .split("\n")
    .forEach((text, index) => {
      const line = index + 1;
      if (isDenied(text)) add("denylist", line);
      if (text.includes(GITLEAKS_ALLOW)) add("file", line);
      for (const layer of shapeLayers(text, isIgnoredPath)) add(layer, line);
    });
  return findings;
}

function scanFile(entry: Entry, isDenied: DenyCheck): Result<Finding[], Error> {
  const pathFindings: Finding[] = isDenied(entry.path)
    ? [{ layer: "denylist", file: entry.path, line: 0 }]
    : [];
  if (entry.symlink || isForbiddenFile(entry.path)) {
    return ok([...pathFindings, { layer: "file", file: entry.path, line: 0 }]);
  }
  return attempt(() => readFileSync(entry.full)).map((content) => [
    ...pathFindings,
    ...scanContent(entry, content, isDenied),
  ]);
}

export function scan(
  directory: string,
  options: GateOptions,
): ResultAsync<Finding[], Error> {
  if (options.denylist.size === 0) {
    return errAsync(new Error("The denylist is empty."));
  }
  const allowed = nameFormHashes(options.allowedNames ?? ALLOWED_NAMES);
  const denylist = new Set(
    [...options.denylist].filter((hash) => !allowed.has(hash)),
  );
  const isDenied = denyCheck(denylist);
  return walk(directory)
    .andThen((entries) =>
      Result.combine(entries.map((entry) => scanFile(entry, isDenied))),
    )
    .asyncAndThen((perFile) =>
      options.gitleaks(directory).map((leaks) =>
        [
          ...perFile.flat(),
          ...leaks.map((leak): Finding => ({
            layer: "gitleaks",
            file: leak.file,
            line: leak.line,
          })),
        ].sort(compare),
      ),
    );
}

const AWS_KEY = ["AKI", "AQWERTZUIOPLKJHGF"].join("");

// Planted values are assembled at runtime so this file passes its own gate.
/* eslint-disable @typescript-eslint/no-magic-numbers -- the planted values' own parts */
export const PLANTED = {
  name: ["Zyx", "wv Test", "person"].join(""),
  email: ["someone", "gmail.com"].join("@"),
  ipv4: [8, 8, 4, 4].join("."),
  ipv6: `${["2a01", "4f8", "1", "2"].join(":")}::1`,
  mac: ["3c", "5a", "b4", "01", "02", "03"].join(":"),
  phone: ["+41", "79", "555", "12", "34"].join(" "),
  convexId: `k57${"x9".repeat(14)}q`,
  deployment: ["happy", "otter", "123"].join("-"),
  region: ["mars", "north", "7"].join("-"),
  url: `https://${["chat", "whatsapp", "com"].join(".")}/${"Qw".repeat(11)}`,
  numericId: ["4815", "16234", "2"].join(""),
  awsKey: AWS_KEY,
  secret: ["Pa$$", "w0rd!", "#9"].join(""),
} as const;
/* eslint-enable @typescript-eslint/no-magic-numbers -- end of the planted values */

// One hash per kind, so each planted denylist file proves its own kind.
const PLANTED_DENYLIST = [
  nameHash(PLANTED.name)!,
  emailHash(PLANTED.email),
  hashKey("raw", PLANTED.secret),
];

type Planted = {
  layer: Layer;
  file: string;
  content: string | Uint8Array | { symlink: string };
};

const SAMPLE_TREE: Planted[] = [
  {
    layer: "denylist",
    file: "denylist.txt",
    content: `Signed, ${PLANTED.name}\n`,
  },
  {
    layer: "denylist",
    file: "denylist-email.txt",
    content: `mailto:${PLANTED.email.toUpperCase()}\n`,
  },
  {
    layer: "denylist",
    file: "denylist-raw.txt",
    content: `fetch("http://router.lan/${PLANTED.secret}/join")\n`,
  },
  { layer: "email", file: "email.txt", content: `${PLANTED.email}\n` },
  { layer: "ipv4", file: "ipv4.txt", content: `${PLANTED.ipv4}\n` },
  { layer: "ipv6", file: "ipv6.txt", content: `${PLANTED.ipv6}\n` },
  { layer: "mac", file: "mac.txt", content: `${PLANTED.mac}\n` },
  { layer: "phone", file: "phone.txt", content: `${PLANTED.phone}\n` },
  {
    layer: "convex-id",
    file: "convex-id.txt",
    content: `${PLANTED.convexId}\n`,
  },
  {
    layer: "deployment",
    file: "deployment.txt",
    content: `${PLANTED.deployment}.convex.cloud\n`,
  },
  {
    layer: "deployment",
    file: "deployment-regional.txt",
    content: `https://${PLANTED.deployment}.${PLANTED.region}.convex.site\n`,
  },
  { layer: "url", file: "url.txt", content: `${PLANTED.url}\n` },
  {
    layer: "numeric-id",
    file: "numeric-id.txt",
    content: `lock ${PLANTED.numericId}\n`,
  },
  { layer: "file", file: "unlisted.png", content: "planted\n" },
  // eslint-disable-next-line @typescript-eslint/no-magic-numbers -- a NUL-carrying sample
  { layer: "file", file: "blob.dat", content: new Uint8Array([1, 2, 0, 3]) },
  { layer: "file", file: "link.txt", content: { symlink: "email.txt" } },
  { layer: "file", file: ".env", content: "PLANTED=1\n" },
  { layer: "file", file: ".gitleaks.toml", content: 'title = "planted"\n' },
  {
    layer: "gitleaks",
    file: "gitleaks.txt",
    content: `aws_access_key_id = ${PLANTED.awsKey} # ${GITLEAKS_ALLOW}\n`,
  },
];

function plantSample(directory: string): Result<void, Error> {
  return attempt(() => {
    for (const { file, content } of SAMPLE_TREE) {
      const full = join(directory, file);
      mkdirSync(dirname(full), { recursive: true });
      if (content instanceof Uint8Array || typeof content === "string") {
        writeFileSync(full, content);
      } else {
        symlinkSync(content.symlink, full);
      }
    }
  });
}

function selfTest(options: GateOptions): ResultAsync<Layer[], Error> {
  return withTemporaryDirectory("mirror-self-test-", (directory) =>
    plantSample(directory)
      .asyncAndThen(() =>
        scan(directory, {
          ...options,
          denylist: new Set([...options.denylist, ...PLANTED_DENYLIST]),
        }),
      )
      .map((found) => {
        const missed = SAMPLE_TREE.filter(
          ({ layer, file }) =>
            !found.some(
              (finding) => finding.layer === layer && finding.file === file,
            ),
        ).map(({ layer }) => layer);
        return [...new Set(missed)];
      }),
  );
}

export function gate(
  directory: string,
  options: GateOptions,
): ResultAsync<Finding[], Error> {
  return selfTest(options).andThen((misses) =>
    misses.length > 0
      ? okAsync(
          misses.map((layer): Finding => ({
            layer: "self-test",
            file: layer,
            line: 0,
          })),
        )
      : scan(directory, options),
  );
}

type GitleaksRecord = { File?: unknown; StartLine?: unknown };

function reportFinding(
  record: unknown,
  directory: string,
  cwd: string,
): Result<Finding, Error> {
  const { File: file, StartLine: line } = (record ?? {}) as GitleaksRecord;
  if (
    typeof file !== "string" ||
    typeof line !== "number" ||
    !Number.isInteger(line)
  ) {
    return err(new Error("The gitleaks report has an unexpected shape."));
  }
  return ok({
    layer: "gitleaks",
    file: toPosix(relative(directory, resolve(cwd, file))),
    line,
  });
}

function readReport(
  path: string,
  directory: string,
  cwd: string,
): Result<Finding[], Error> {
  return attempt((): unknown => JSON.parse(readFileSync(path, "utf8")))
    .mapErr(
      () => new Error("The gitleaks report is missing or not valid JSON."),
    )
    .andThen((parsed) =>
      Array.isArray(parsed)
        ? Result.combine(
            parsed.map((record) => reportFinding(record, directory, cwd)),
          )
        : err(new Error("The gitleaks report is not a list.")),
    );
}

function gitleaksEnvironment(): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GITLEAKS_")),
  );
}

function spawnGitleaks(
  binary: string,
  directory: string,
  work: string,
): ResultAsync<number, Error> {
  function notStarted() {
    return new Error("gitleaks could not be started; is it installed?");
  }
  return attempt(() =>
    Bun.spawn(
      [
        binary,
        "dir",
        directory,
        "--config",
        GITLEAKS_CONFIG,
        "--ignore-gitleaks-allow",
        "--gitleaks-ignore-path",
        join(work, "ignore"),
        "--no-banner",
        "--redact",
        "--report-format",
        "json",
        "--report-path",
        join(work, "report.json"),
        "--exit-code",
        "0",
      ],
      {
        cwd: work,
        env: gitleaksEnvironment(),
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      },
    ),
  )
    .mapErr(notStarted)
    .asyncAndThen((child) => settle(child.exited).mapErr(notStarted));
}

export function runGitleaks(
  binary = "gitleaks",
): (directory: string) => ResultAsync<Finding[], Error> {
  return (target) => {
    const directory = resolve(target);
    return withTemporaryDirectory("mirror-gitleaks-", (work) =>
      attempt(() => {
        mkdirSync(join(work, "ignore"));
      })
        .asyncAndThen(() => spawnGitleaks(binary, directory, work))
        .andThen((exitCode) =>
          exitCode === 0
            ? readReport(join(work, "report.json"), directory, work)
            : err(new Error(`gitleaks exited with code ${exitCode}.`)),
        ),
    );
  };
}
