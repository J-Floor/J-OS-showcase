const MIN_OVERLAP = 0.6;

type Token = { text: string; start: number; end: number };

function tokens(value: string): Token[] {
	return [...value.matchAll(/\S+/g)].map((match) => ({
		text: match[0],
		start: match.index,
		end: match.index + match[0].length,
	}));
}

function norm(word: string): string {
	// oxlint-disable-next-line eslint/no-restricted-properties -- token comparison, not UI text
	return word.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, "");
}

/** Models paraphrase; the board needs the message's own words. Exact substring, else the best same-length window, cut from the message as written. */
function snapToMessage(field: string, text: string): string | null {
	if (field && text.includes(field)) return field;
	const target = tokens(field)
		.map((token) => norm(token.text))
		.filter(Boolean);
	const source = tokens(text);
	if (target.length === 0 || target.length > source.length) return null;
	let best: { score: number; start: number } = { score: 0, start: 0 };
	for (let start = 0; start + target.length <= source.length; start += 1) {
		const window = source
			.slice(start, start + target.length)
			.map((token) => norm(token.text));
		const score = overlap(target, window) / target.length;
		if (score > best.score) best = { score, start };
	}
	if (best.score < MIN_OVERLAP) return null;
	const first = source[best.start];
	const last = source[best.start + target.length - 1];
	return first && last ? text.slice(first.start, last.end) : null;
}

/** The message's own words for a field: the first field that snaps to the text. */
export function snapFirst(
	text: string,
	...fields: (string | null)[]
): string | undefined {
	for (const field of fields) {
		const result = field ? snapToMessage(field, text) : null;
		if (result) return result;
	}
	return undefined;
}

/** Multiset overlap: each window token answers at most one target token. */
function overlap(target: string[], window: string[]): number {
	const remaining = [...window];
	let matched = 0;
	for (const word of target) {
		const index = remaining.indexOf(word);
		if (index === -1) continue;
		remaining.splice(index, 1);
		matched += 1;
	}
	return matched;
}
