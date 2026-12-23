import { For } from "solid-js";

import styles from "./Space.module.scss";
import { spaceCopy } from "./spaceCopy.ts";
import { SpaceIcon } from "./SpaceIcon.tsx";
import { SpaceMap } from "./SpaceMap.tsx";

/**
 * The words of the space story: the home of the community, then three groups
 * about the physical space. Over the pinned stage they arrive beside the map
 * in the last card; without scroll motion they are a plain block with the map
 * next to them.
 */
export function SpaceLayer() {
	return (
		<div class={styles.layer}>
			<div class={styles.mapWrap}>
				<SpaceMap drawsItself />
			</div>
			<div class={styles.copy}>
				<h2 id="space-title">{spaceCopy.title}</h2>
				<div class={styles.intro} style={{ "--i": 0 }}>
					{spaceCopy.intro}
				</div>
				<ol class={styles.groups}>
					<For each={spaceCopy.groups}>
						{(group, index) => (
							<li style={{ "--i": index() + 1 }}>
								<SpaceIcon
									name={group.icon}
									class={styles.icon}
								/>
								<div>
									<h3>{group.title}</h3>
									<span>{group.text}</span>
								</div>
							</li>
						)}
					</For>
				</ol>
			</div>
		</div>
	);
}
