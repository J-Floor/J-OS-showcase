import type { CommandPaletteItem } from "@j-os/design-system";

import {
	ACTIVITY_PAGES,
	type ActivityModule,
	type ActivityPage,
} from "../../../convex/lib/activity/kinds.ts";
import type { CanSentence } from "../../lib/ability.tsx";
import type { ActionDescriptor, PageTarget } from "../actions/shortcuts.ts";
import { ICONS } from "../icons.ts";

import { logUrl } from "./logLinks.ts";
import { PAGE_LABEL } from "./moduleLabels.ts";

/** The log's two entry points take the same gate and destination. */
type ViewLogOptions = {
	/** From `useCan()`: read on each answer, so role changes apply. */
	can: CanSentence;
	/** From `useNavigate()`. */
	navigate: (path: string) => void;
};

/** The board-only "View log" header action for one page's log. The optional
 *  `module` accessor is read when the action runs, so it follows the active
 *  tab; a page with no module to pick omits it and its log URL names the page
 *  alone. */
export function viewLogAction(
	page: ActivityPage,
	options: ViewLogOptions,
	module?: () => ActivityModule | undefined
): ActionDescriptor<PageTarget> {
	return {
		id: `view-log-${page}`,
		label: "View log",
		icon: ICONS.log,
		hotkey: "L",
		can: () => options.can.I("view").the("Log"),
		run: () => {
			const chosen = module?.();
			options.navigate(
				logUrl(
					chosen === undefined ? { page } : { page, module: chosen }
				)
			);
		},
	};
}

/** One palette entry per page's log ("Events log"), or none when the viewer
 *  cannot view the log. Same gate and destination as the action. */
export function viewLogPaletteItems(
	options: ViewLogOptions
): CommandPaletteItem[] {
	if (!options.can.I("view").the("Log")) return [];
	return ACTIVITY_PAGES.map((page) => {
		return {
			value: `log:${page}`,
			label: `${PAGE_LABEL[page]} log`,
			group: "Log",
			icon: ICONS.log,
			onSelect: () => {
				options.navigate(logUrl({ page }));
			},
		};
	});
}
