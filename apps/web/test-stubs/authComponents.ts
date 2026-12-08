import betterAuthTest from "@convex-dev/better-auth/test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import type { convexTest } from "convex-test";

type Backend = ReturnType<typeof convexTest>;

/** Register the components a sign-in touches (auth and rate limits) on a
 *  test backend, and return it. */
export function withAuthComponents<Target extends Backend>(
	backend: Target
): Target {
	betterAuthTest.register(backend);
	rateLimiterTest.register(backend);
	return backend;
}
