import type { CommandPaletteItem } from "@j-os/design-system";

import {
	ACTIVITY_MODULES,
	type ActivityModule,
} from "../../../convex/lib/activity/kinds.ts";
import type { CanSentence } from "../../lib/ability.tsx";
import type { ActionDescriptor, PageTarget } from "../actions/shortcuts.ts";
import { ICONS } from "../icons.ts";

import { logUrl } from "./logLinks.ts";
import { MODULE_LABEL } from "./moduleLabels.ts";

/** The log's two entry points take the same gate and destination. */
type ViewLogOptions = {
	/** From `useCan()`: read on each answer, so role changes apply. */
	can: CanSentence;
	/** From `useNavigate()`. */
	navigate: (path: string) => void;
};

/** The board-only "View log" header action for one module's log. */
export function viewLogAction(
	module: ActivityModule,
	options: ViewLogOptions
): ActionDescriptor<PageTarget> {
	return {
		id: `view-log-${module}`,
		label: "View log",
		icon: ICONS.log,
		hotkey: "L",
		can: () => options.can.I("view").the("Log"),
		run: () => {
			options.navigate(logUrl({ module }));
		},
	};
}

/** One palette entry per module's log ("Events log"), or none when the
 *  viewer cannot view the log. Same gate and destination as the action. */
export function viewLogPaletteItems(
	options: ViewLogOptions
): CommandPaletteItem[] {
	if (!options.can.I("view").the("Log")) return [];
	return ACTIVITY_MODULES.map((module) => {
		return {
			value: `log:${module}`,
			label: `${MODULE_LABEL[module]} log`,
			group: "Log",
			icon: ICONS.log,
			onSelect: () => {
				options.navigate(logUrl({ module }));
			},
		};
	});
}
