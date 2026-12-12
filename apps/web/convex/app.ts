import { MIN_BUILD } from "./legacy/minBuild.ts";
import { publicEndpoint } from "./lib/functions.ts";

/** The oldest supported build. Signed-out builds read it too, so it is public.
 *  Never retire or rename this function: `UpdateGate` sits above the error
 *  boundary, so a missing function would blank every build. */
export const minBuild = publicEndpoint.asQuery({
	args: {},
	handler: (): string => MIN_BUILD,
});
