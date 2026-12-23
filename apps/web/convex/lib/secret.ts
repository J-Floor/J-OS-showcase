async function digest(value: string): Promise<Uint8Array> {
	return new Uint8Array(
		await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))
	);
}

/** Whether `given` is the configured secret. Compares fixed-length digests
 *  byte by byte without stopping early. An unset secret matches nothing. */
export async function secretMatches(
	given: string | null,
	expected: string | undefined
): Promise<boolean> {
	if (!expected || given === null) return false;
	const [left, right] = await Promise.all([digest(given), digest(expected)]);
	let difference = 0;
	for (const [index, byte] of left.entries())
		difference |= byte ^ (right[index] ?? 0);
	return difference === 0;
}

const BEARER = "Bearer ";

/** Whether an `Authorization` header carries the configured secret as a
 *  bearer token. A missing header, another scheme or an unset secret
 *  matches nothing. */
export async function bearerMatches(
	header: string | null,
	expected: string | undefined
): Promise<boolean> {
	const given = header?.startsWith(BEARER)
		? header.slice(BEARER.length)
		: null;
	return secretMatches(given, expected);
}

export type TokenAccess = "ok" | "unauthorized" | "not found";

/** Whether a CI job may read a route: it must carry the configured token.
 *  With no token configured the route does not exist. */
export async function tokenAccess(
	authorization: string | null,
	token: string | undefined
): Promise<TokenAccess> {
	if (!token) return "not found";
	return (await bearerMatches(authorization, token)) ? "ok" : "unauthorized";
}
