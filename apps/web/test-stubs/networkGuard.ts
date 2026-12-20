// What a web test gets instead of the network. test-stubs/setup.ts installs these
// before every test file and again after every test, so a test that replaces one
// (vi.stubGlobal, or an assignment) gets the guard back when it ends. A test that
// needs a response stubs the call itself. Each stand-in fails at once and names
// what it was asked to reach.

const BLOCKED = "Network access is blocked in tests";

function requestedUrl(input: unknown): string {
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.href;
	if (input instanceof Request) return input.url;
	return String(input);
}

function blockedError(kind: string, target?: unknown): Error {
	const what =
		target === undefined ? kind : `${kind} ${requestedUrl(target)}`;
	return new Error(
		`${BLOCKED}: ${what}. Stub it in the test (vi.stubGlobal) or give the code a fake.`
	);
}

export function refuseFetch(input: unknown): Promise<never> {
	return Promise.reject(blockedError("fetch", input));
}

function refusedConstructor(kind: string) {
	return function refuse(target?: unknown): never {
		throw blockedError(kind, target);
	};
}

export const RefusedWebSocket = refusedConstructor("WebSocket");
export const RefusedEventSource = refusedConstructor("EventSource");
export const RefusedXMLHttpRequest = refusedConstructor("XMLHttpRequest");
