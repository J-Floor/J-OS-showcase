import { parseUrl } from "@j-os/result";
import { err, ok, type Result } from "neverthrow";

import type { InputError } from "./errors/input.ts";

export const MAX_LINKS = 4;
export const MAX_URL_LENGTH = 2000;
const MAX_LABEL_LENGTH = 200;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * A link an applicant typed, as the board may click it: scheme defaulted to
 * https, parsed, and only http(s) allowed. `null` for anything else —
 * `javascript:`, `data:`, `blob:`, or text `new URL` cannot parse.
 */
export function normalizeHttpUrl(url: string): string | null {
	const trimmed = url.trim();
	if (trimmed === "") return null;
	const withScheme = URL_SCHEME.test(trimmed)
		? trimmed
		: `https://${trimmed}`;
	return parseUrl(withScheme)
		.map((parsed) =>
			parsed.protocol === "http:" || parsed.protocol === "https:"
				? parsed.href
				: null
		)
		.unwrapOr(null);
}

/**
 * Guard + normalize `venture.links` before they are persisted, on every path
 * that writes them (public sign-up, own-profile edit). Returns the links as
 * they must be stored, or the first violation.
 */
export function parseSafeLinks(
	links: { label: string; url: string }[]
): Result<{ label: string; url: string }[], InputError> {
	if (links.length > MAX_LINKS) return err({ type: "TooManyLinks" });
	const safe: { label: string; url: string }[] = [];
	for (const { label, url } of links) {
		if (url.length > MAX_URL_LENGTH || label.length > MAX_LABEL_LENGTH)
			return err({ type: "LinkTooLong" });
		const normalized = normalizeHttpUrl(url);
		if (normalized === null) return err({ type: "LinkNotHttp" });
		safe.push({ label, url: normalized });
	}
	return ok(safe);
}

export const MAX_URLS_PER_TEXT = 20;
const URL_TOKEN = new RegExp(
	`(?<![\\w.@-])(?:https?://|www\\.)[^\\s<>"]{1,${String(MAX_URL_LENGTH + 1)}}`,
	"gi"
);
const TRAILING_PUNCTUATION = `.,;:!?'"]*_}\``;
const HTTP_SCHEME = /^https?:\/\//i;
const WWW_HOST = /^www\.[^./?#:]+\.[^/?#:]/i;

/** A matched token without the punctuation that ends a sentence around it.
 *  A closing paren goes only when it has no opening partner in the URL.
 *  One pass: the paren counts are taken once and updated as parens go. */
function trimToken(token: string): string {
	let opens = 0;
	let closes = 0;
	for (const char of token) {
		if (char === "(") opens += 1;
		else if (char === ")") closes += 1;
	}
	let end = token.length;
	while (end > 0) {
		const char = token.charAt(end - 1);
		if (char === ")" && closes > opens) closes -= 1;
		else if (!TRAILING_PUNCTUATION.includes(char)) break;
		end -= 1;
	}
	return token.slice(0, end);
}

/** A link needs a scheme, or a www host with at least one more label. */
function isLinkToken(token: string): boolean {
	return HTTP_SCHEME.test(token) || WWW_HOST.test(token);
}

export type UrlSegment = { kind: "url"; text: string; url: string };
export type LinkSegment = { kind: "text"; text: string } | UrlSegment;

/** True when the match stopped at the length cap with more URL characters
 *  after it, so the token was cut and a link to the prefix would be wrong. */
function isCutByCap(text: string, match: RegExpExecArray): boolean {
	return (
		match[0].length === MAX_URL_LENGTH + 1 &&
		/[^\s<>"]/.test(text.charAt(match.index + match[0].length))
	);
}

/** The text cut into plain parts and links (http, https, www.), as the board
 *  and members see it rendered. At most MAX_URLS_PER_TEXT distinct links. */
export function linkSegments(text: string): LinkSegment[] {
	const out: LinkSegment[] = [];
	const seen = new Set<string>();
	let last = 0;
	function pushText(part: string) {
		if (part === "") return;
		const previous = out.at(-1);
		if (previous?.kind === "text") previous.text += part;
		else out.push({ kind: "text", text: part });
	}
	for (const match of text.matchAll(URL_TOKEN)) {
		const token = trimToken(match[0]);
		const url =
			isCutByCap(text, match) ||
			token.length > MAX_URL_LENGTH ||
			!isLinkToken(token)
				? null
				: normalizeHttpUrl(token);
		const isLink =
			url !== null && (seen.has(url) || seen.size < MAX_URLS_PER_TEXT);
		if (!isLink) continue;
		seen.add(url);
		pushText(text.slice(last, match.index));
		out.push({ kind: "url", text: token, url });
		last = match.index + token.length;
	}
	pushText(text.slice(last));
	return out;
}

/** The links among these segments. */
export function urlSegments(segments: LinkSegment[]): UrlSegment[] {
	return segments.filter((part) => part.kind === "url");
}

/** The distinct urls among these segments, in order of first appearance. */
export function distinctUrls(segments: readonly LinkSegment[]): string[] {
	return [
		...new Set(
			segments
				.filter((part) => part.kind === "url")
				.map((part) => part.url)
		),
	];
}

/** The distinct links in a text, normalized, as the server stores verdicts. */
export function extractUrls(text: string | undefined): string[] {
	return text ? distinctUrls(linkSegments(text)) : [];
}
