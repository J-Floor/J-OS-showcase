import type { JSX } from "solid-js";

import { api } from "../../../../convex/_generated/api";
import {
	buildParts,
	DEV_BUILD,
	NO_BUILD,
	type ActiveBuild,
} from "../../../../convex/lib/builds.ts";
import { useQuery } from "../../../shared/data/useQuery.ts";
import { BreakdownCard, type BreakdownRow } from "../BreakdownCard.tsx";

const RESERVED_LABELS: Record<typeof NO_BUILD | typeof DEV_BUILD, string> = {
	[NO_BUILD]: "Before build tracking",
	[DEV_BUILD]: "Development",
};

function isReserved(build: string): build is keyof typeof RESERVED_LABELS {
	return Object.hasOwn(RESERVED_LABELS, build);
}

/** The build's name for the board: its date, time and commit, or the two
 *  reserved builds by name. Input that is neither reads as it is. */
export function buildLabel(build: string): string {
	const parts = buildParts(build);
	if (parts) return `${parts.date} ${parts.time} · ${parts.sha}`;
	return isReserved(build) ? RESERVED_LABELS[build] : build;
}

function rowOf(active: ActiveBuild): BreakdownRow {
	return { label: buildLabel(active.build), count: active.viewerDays };
}

function sumViewerDays(builds: ActiveBuild[]): number {
	return builds.reduce((sum, build) => sum + build.viewerDays, 0);
}

/** The builds the app ran in the last seven days, by viewer-days. */
export function ActiveBuilds(): JSX.Element {
	const builds = useQuery(api.appViews.activeBuilds, () => ({}));
	function list(): ActiveBuild[] {
		return builds.data() ?? [];
	}
	return (
		<BreakdownCard
			title="Active builds (7 days)"
			rows={list().map((active) => rowOf(active))}
			total={sumViewerDays(list())}
		/>
	);
}
