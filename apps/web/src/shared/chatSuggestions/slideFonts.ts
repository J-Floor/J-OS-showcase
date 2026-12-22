import azeretMonoUrl from "@fontsource-variable/azeret-mono/files/azeret-mono-latin-wght-normal.woff2?url";
import manropeUrl from "@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2?url";

import type { FontFace } from "../../../convex/lib/tv/slideBase.ts";

/** The slides' fonts in the sheet's preview: the app's own latin files, the ones the design system loads. The TV pack's font data (`convex/lib/tv/eventFonts.ts`) is server data and stays out of this bundle. */
export const SLIDE_FONTS: FontFace[] = [
	{ family: "Manrope", weights: "200 800", url: manropeUrl },
	{ family: "Azeret Mono", weights: "100 900", url: azeretMonoUrl },
];
