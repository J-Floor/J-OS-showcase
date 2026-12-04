import { For, Show, createMemo } from "solid-js";

import { distinctUrls, linkSegments } from "../../../convex/lib/safeUrl.ts";

import styles from "./LinkifiedText.module.scss";
import { SafeLinkView } from "./SafeLink.tsx";
import { useFlaggedLinks } from "./useFlaggedLinks.ts";

/** Typed text with its links made clickable, one Safe Browsing lookup for
 *  all of them. A flagged link stays text with a warning. */
export function LinkifiedText(props: {
	text: string | undefined;
	class?: string;
}) {
	const segments = createMemo(() => linkSegments(props.text ?? ""));
	const flagged = useFlaggedLinks(() => distinctUrls(segments()));
	return (
		<span class={`${styles.text} ${props.class ?? ""}`.trim()}>
			<For each={segments()}>
				{(part) => (
					<Show
						when={part.kind === "url" && part}
						fallback={part.text}
					>
						{(link) => (
							<SafeLinkView
								url={link().url}
								label={link().text}
								threat={flagged()[link().url]}
							/>
						)}
					</Show>
				)}
			</For>
		</span>
	);
}
