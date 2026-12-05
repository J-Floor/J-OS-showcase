// Linted with the shared config by mustUseResult.test.js: each Promise.reject
// is reported, called or passed on.

export function fail(): Promise<never> {
	return Promise.reject(new Error("Not JSON"));
}

export function failLater(): Promise<string> {
	return Promise.resolve("").then((text) =>
		text === "" ? Promise.reject(new Error("empty")) : text
	);
}
