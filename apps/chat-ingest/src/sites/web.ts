import {
	err,
	ok,
	Result,
	ResultAsync,
	type Result as ResultType,
} from "neverthrow";

import { PICTURE_MAX_BYTES, PICTURE_TYPES } from "../contract.ts";
import { readLimited } from "../readLimited.ts";

/** The fetch the site readers call; tests pass a fake, never the network. */
export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

type WebFailure = {
	kind:
		| "not-allowed"
		| "redirects"
		| "status"
		| "too-large"
		| "unsupported"
		| "network";
};

const TIMEOUT_MS = 15_000;
const PAGE_MAX_BYTES = 2_000_000;
const REDIRECTS_MAX = 3;
const MOVED_PERMANENTLY = 301;
const FOUND = 302;
const SEE_OTHER = 303;
const TEMPORARY_REDIRECT = 307;
const PERMANENT_REDIRECT = 308;
const REDIRECT_STATUSES = [
	MOVED_PERMANENTLY,
	FOUND,
	SEE_OTHER,
	TEMPORARY_REDIRECT,
	PERMANENT_REDIRECT,
];
const SCRIPT_OPEN = "<script";
const SCRIPT_CLOSE = "</script";
const GRAPH_DEPTH_MAX = 20;
const JSON_LD_TYPE = /type=["']application\/ld\+json["']/i;

/** Parses a URL, or null when it is not one. */
export function parseUrl(raw: string): URL | null {
	return Result.fromThrowable(
		() => new URL(raw),
		() => null
	)().unwrapOr(null);
}

/** A URL the bot may open: https, the default port, no login, and one of the hosts. */
export function allowedUrl(
	raw: string | URL,
	hosts: readonly string[]
): URL | null {
	const url = typeof raw === "string" ? parseUrl(raw) : raw;
	const isAllowed =
		url?.protocol === "https:" &&
		url.port === "" &&
		url.username === "" &&
		url.password === "" &&
		hosts.includes(url.hostname);
	return isAllowed ? url : null;
}

/** The redirect's target, when it is an allowed URL on one of the hosts. */
function hopOf(
	response: Response,
	from: URL,
	hosts: readonly string[]
): URL | null {
	const location = response.headers.get("location") ?? "";
	const target = Result.fromThrowable(
		() => new URL(location, from),
		() => null
	)().unwrapOr(null);
	return target === null ? null : allowedUrl(target, hosts);
}

/** One GET; a fetcher that throws, rather than rejects, is a network failure too. */
function requestOnce(url: URL, fetcher: Fetcher): Promise<Response | null> {
	return Promise.resolve()
		.then(() =>
			fetcher(url.href, {
				redirect: "manual",
				signal: AbortSignal.timeout(TIMEOUT_MS),
			})
		)
		.catch(() => null);
}

/** GET by hand: each hop is checked against the hosts before it is requested. */
async function fetchFollowing(
	start: URL,
	hosts: readonly string[],
	fetcher: Fetcher
): Promise<ResultType<Response, WebFailure>> {
	let url = start;
	for (let redirects = 0; ; redirects += 1) {
		const response = await requestOnce(url, fetcher);
		if (!response) return err({ kind: "network" });
		if (!REDIRECT_STATUSES.includes(response.status))
			return response.ok ? ok(response) : err({ kind: "status" });
		if (redirects === REDIRECTS_MAX) return err({ kind: "redirects" });
		const next = hopOf(response, url, hosts);
		if (next === null) return err({ kind: "not-allowed" });
		url = next;
	}
}

async function* noBytes(): AsyncGenerator<Uint8Array> {
	await Promise.resolve();
	yield* [];
}

/** Reads the body to at most `max` bytes; a body that is cut off by the network is a failure. */
async function readBody(
	response: Response,
	max: number
): Promise<ResultType<Uint8Array, WebFailure>> {
	const read = await ResultAsync.fromPromise(
		(async () => readLimited(response.body ?? noBytes(), max))(),
		(): WebFailure => ({ kind: "network" })
	);
	if (read.isErr()) return err(read.error);
	return read.value === null ? err({ kind: "too-large" }) : ok(read.value);
}

/** A page's HTML from one of the hosts, read to at most 2 MB. */
export async function fetchPage(
	link: string,
	hosts: readonly string[],
	fetcher: Fetcher
): Promise<ResultType<string, WebFailure>> {
	const start = allowedUrl(link, hosts);
	if (start === null) return err({ kind: "not-allowed" });
	const response = await fetchFollowing(start, hosts, fetcher);
	if (response.isErr()) return err(response.error);
	const bytes = await readBody(response.value, PAGE_MAX_BYTES);
	return bytes.map((body) => new TextDecoder().decode(body));
}

/** A picture from one of the hosts: a picture type, at most 8 MiB. */
export async function fetchPicture(
	link: string,
	hosts: readonly string[],
	fetcher: Fetcher
): Promise<ResultType<{ bytes: Uint8Array; contentType: string }, WebFailure>> {
	const start = allowedUrl(link, hosts);
	if (start === null) return err({ kind: "not-allowed" });
	const response = await fetchFollowing(start, hosts, fetcher);
	if (response.isErr()) return err(response.error);
	// A content type is compared as sent; picture types are lower case.
	const contentType =
		response.value.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
	if (!(PICTURE_TYPES as readonly string[]).includes(contentType))
		return err({ kind: "unsupported" });
	const bytes = await readBody(response.value, PICTURE_MAX_BYTES);
	return bytes.map((body) => ({ bytes: body, contentType }));
}

/** Each script element of the page: its attributes and its body. An open tag with no close ends the search. */
function scriptsOf(html: string): { attributes: string; body: string }[] {
	// A to Z only: lower-casing other letters ("İ") can change the length, and with it every position.
	const lower = html.replaceAll(/[A-Z]+/g, (letters) =>
		// oxlint-disable-next-line eslint/no-restricted-properties -- a tag name lookup, not UI text
		letters.toLowerCase()
	);
	const scripts: { attributes: string; body: string }[] = [];
	let open = lower.indexOf(SCRIPT_OPEN);
	while (open !== -1) {
		const openEnd = html.indexOf(">", open);
		const close =
			openEnd === -1 ? -1 : lower.indexOf(SCRIPT_CLOSE, openEnd);
		const closeEnd = close === -1 ? -1 : html.indexOf(">", close);
		if (closeEnd === -1) break;
		const attributes = html.slice(open + SCRIPT_OPEN.length, openEnd);
		if (attributes === "" || /^\s/.test(attributes))
			scripts.push({ attributes, body: html.slice(openEnd + 1, close) });
		open = lower.indexOf(SCRIPT_OPEN, closeEnd + 1);
	}
	return scripts;
}

/** Every JSON-LD node of the page: a script's object, each item of an array, and the members of @graph. Broken JSON is skipped. */
export function jsonLdNodes(html: string): Record<string, unknown>[] {
	const nodes: Record<string, unknown>[] = [];
	for (const script of scriptsOf(html)) {
		if (!JSON_LD_TYPE.test(script.attributes)) continue;
		const parsed = Result.fromThrowable(
			() => JSON.parse(script.body) as unknown,
			() => null
		)();
		if (parsed.isOk()) nodes.push(...flatten(parsed.value, 0));
	}
	return nodes;
}

/** The nodes inside a value, nested no deeper than GRAPH_DEPTH_MAX levels. */
function flatten(value: unknown, depth: number): Record<string, unknown>[] {
	if (depth > GRAPH_DEPTH_MAX) return [];
	if (Array.isArray(value))
		return value.flatMap((item) => flatten(item, depth + 1));
	if (typeof value !== "object" || value === null) return [];
	const record = value as Record<string, unknown>;
	return [record, ...flatten(record["@graph"], depth + 1)];
}
