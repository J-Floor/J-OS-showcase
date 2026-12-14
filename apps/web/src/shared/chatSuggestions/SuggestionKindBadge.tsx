import { Badge } from "@j-os/design-system";

import type { Doc } from "../../../convex/_generated/dataModel";

import { kindLabel } from "./summary.ts";

/** The suggestion's kind as a badge. The sheet's badge strip and a CLI kind row both show it. */
export function SuggestionKindBadge(props: {
	kind: Doc<"chatSuggestions">["kind"];
}) {
	return <Badge>{kindLabel(props.kind)}</Badge>;
}
