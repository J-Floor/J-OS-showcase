import { EmptyState, type TStatus } from "@j-os/design-system";

import { ICONS } from "../../shared/icons.ts";

/** Glyphs for the CLI pages' end screens and limit lists, by meaning. */
export const CLI_ICONS = {
	approved: ICONS.check,
	denied: ICONS.blocked,
	expired: ICONS.warning,
	loadFailed: ICONS.warning,
	used: ICONS.lock,
	notFound: ICONS.info,
	can: ICONS.check,
	cannot: ICONS.blocked,
} as const;

/** An end screen of a CLI page: an icon, a title and the next step. Built on
 *  the design system's EmptyState, which centres its own content, so the card's
 *  start alignment does not reach it. */
export function CliEndState(props: {
	status: TStatus;
	icon: string;
	title: string;
	next: string;
}) {
	return (
		<EmptyState
			status={props.status}
			icon={props.icon}
			title={props.title}
			description={props.next}
		/>
	);
}
