// Linted with the shared config by mustUseResult.test.js: an inline disable
// with a reason is accepted, one without a reason is reported.

export function parse(text: string): unknown {
	// eslint-disable-next-line no-restricted-syntax -- the fixture's accepted exception
	try {
		return JSON.parse(text);
	} catch {
		// eslint-disable-next-line no-restricted-syntax
		throw new Error("Not JSON");
	}
}
