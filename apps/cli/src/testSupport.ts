import type { Keychain } from "./tokenStore.ts";

type MemoryKeychain = Keychain & { values: Map<string, string> };

export function memoryKeychain(): MemoryKeychain {
	const values = new Map<string, string>();
	return {
		values,
		read(account) {
			return Promise.resolve(values.get(account) ?? null);
		},
		write(account, secret) {
			values.set(account, secret);
			return Promise.resolve();
		},
		erase(account) {
			values.delete(account);
			return Promise.resolve();
		},
	};
}

function rejected<Value>(error: Error): Promise<Value> {
	// oxlint-disable-next-line no-restricted-properties -- a test double must return a rejected promise, as a failed fetch or keychain call does
	return Promise.reject(error);
}

function refuseKeychain(): Promise<never> {
	return rejected(new Error("no keychain service"));
}

export function brokenKeychain(): Keychain {
	return {
		read: refuseKeychain,
		write: refuseKeychain,
		erase: refuseKeychain,
	};
}

export type Reply =
	| { status: number; body?: unknown }
	| { networkError: string };

function urlOf(input: string | URL | Request): string {
	if (typeof input === "string") return input;
	return input instanceof URL ? input.href : input.url;
}

function replyFor(reply: Reply): Promise<Response> {
	if ("networkError" in reply) {
		return rejected(new TypeError(reply.networkError));
	}
	return Promise.resolve(
		new Response(
			reply.body === undefined ? null : JSON.stringify(reply.body),
			{
				status: reply.status,
				headers: { "content-type": "application/json" },
			}
		)
	);
}

// Serves the queued replies in order and records every request.
export function scriptedFetch(replies: Reply[]) {
	const requests: { url: string; init: RequestInit | undefined }[] = [];
	function fetcher(
		input: string | URL | Request,
		init?: RequestInit
	): Promise<Response> {
		requests.push({ url: urlOf(input), init });
		const reply = replies.shift();
		if (reply === undefined) {
			return rejected(new Error("scriptedFetch: no reply queued"));
		}
		return replyFor(reply);
	}
	return { fetch: fetcher, requests };
}
