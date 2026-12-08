import {
	type CommitResult,
	Query,
	type SelectRootProps,
	Skeleton,
} from "@j-os/design-system";

import type { Id } from "../../../../convex/_generated/dataModel";
import { PersonSelect } from "../../../shared/components/PersonSelect.tsx";
import { useHosts } from "../data/communityData.tsx";
import { personFields } from "../fields.ts";

/** Picker for a guest's "hosted by" person: the board members and admins the
 * backend lists as hosts (`people.listHosts`), shown as they come. The value
 * stored is that person's id (rename-safe). When a guest only has a legacy
 * unresolved name, pass it as `placeholder` so the board sees who to re-pick.
 * Commits immediately on change (clear = null), on the `SingleSelect` commit
 * contract: a refused save reverts the picker. */
export function HostSelect<Key = unknown>(
	props: Partial<Pick<SelectRootProps, "label" | "defaultOpen">> & {
		value?: Id<"people"> | null | undefined;
		/** The guest's legacy host name, when nobody has resolved it to a host
		 *  yet: shown as the placeholder so the board sees who to re-pick. */
		legacyHost?: string | undefined;
		/** The record shown, for a picker reused across rows. */
		resetKey?: Key | undefined;
		onCommit?: (
			value: Id<"people"> | null,
			key: Key | undefined
		) => CommitResult;
	}
) {
	const hosts = useHosts();

	return (
		<Query.Root data={hosts.data()}>
			<Query.Skeleton>
				<Skeleton width="medium" />
			</Query.Skeleton>
			<Query.Content of={hosts.data()}>
				{() => (
					<PersonSelect<Key>
						// A visible label, else "Hosted by" hidden, for a row or cell
						// that already says so.
						label={props.label ?? personFields.hostedById.label}
						labelHidden={props.label === undefined}
						placeholder={
							props.legacyHost
								? `${props.legacyHost} — re-pick`
								: "Pick a host"
						}
						defaultOpen={props.defaultOpen}
						allowClearing
						people={hosts.data() ?? []}
						value={props.value}
						resetKey={props.resetKey}
						onCommit={props.onCommit}
					/>
				)}
			</Query.Content>
		</Query.Root>
	);
}
