import { DEV_BUILD } from "../../convex/lib/builds.ts";

/** The build this bundle is: baked in by `vite.config.ts`. */
export const BUILD_ID: string =
	(import.meta.env.VITE_BUILD_ID as string | undefined) ?? DEV_BUILD;
