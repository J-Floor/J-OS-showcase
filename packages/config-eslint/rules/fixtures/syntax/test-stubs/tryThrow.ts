// Linted with the shared config by mustUseResult.test.js: test support may
// try, throw and reject.

export function fail(): void {
	try {
		throw new Error("stub");
	} finally {
		globalThis.name = "";
	}
}

export function reject(): Promise<never> {
	return Promise.reject(new Error("stub"));
}
