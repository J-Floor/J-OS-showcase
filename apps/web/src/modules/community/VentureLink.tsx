import type { Doc } from "../../../convex/_generated/dataModel";
import { SafeLink } from "../../shared/links/SafeLink.tsx";

/** One link on a venture, as the schema stores it. */
export type VentureLinkValue = NonNullable<
	NonNullable<Doc<"people">["venture"]>["links"]
>[number];

/** One venture link as the board sees it; `SafeLink` adds the warning. */
export function VentureLink(props: { link: VentureLinkValue; class?: string }) {
	return (
		<SafeLink
			url={props.link.url}
			label={props.link.label || undefined}
			class={props.class}
		/>
	);
}
