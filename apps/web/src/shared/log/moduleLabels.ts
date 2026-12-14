import {
	ACTIVITY_MODULES,
	ACTIVITY_PAGES,
	type ActivityModule,
	type ActivityPage,
} from "../../../convex/lib/activity/kinds.ts";
import { labelsFor } from "../enumLabels.ts";

/** The name of each module: the filter chip a row files under, the feature its
 *  meta line names, and the chip's label. The server's labels for the module
 *  enum. The palette names a page's log with `PAGE_LABEL` instead. */
export const MODULE_LABEL: Record<ActivityModule, string> =
	labelsFor(ACTIVITY_MODULES);

/** The name of each page: the log's segment. A page holds one or more
 *  modules (`modulesOf`), and its name is the app page's name. The server's
 *  labels for the page enum. */
export const PAGE_LABEL: Record<ActivityPage, string> =
	labelsFor(ACTIVITY_PAGES);
