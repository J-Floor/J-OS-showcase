import type { CanSentence } from "../lib/ability.tsx";
import { prefetch, whenAnswered } from "../shared/data/queryKeeper.ts";
import type { ListQuery, ModuleManifest } from "../shared/moduleManifest.ts";

import { modules } from "./registry.ts";

/** Loads a module's page chunk ahead of a visit. Failures are ignored. */
export function preloadView(module: ModuleManifest): void {
	void module.view.preload().catch(() => {});
}

/** The list queries this viewer may read: those with no `needs`, or whose
 *  `needs` the viewer holds. */
function readableQueries(
	module: ModuleManifest,
	can: CanSentence
): readonly ListQuery[] {
	return (module.listQueries ?? []).filter(
		({ needs }) => !needs || can.I(needs.action).the(needs.subject)
	);
}

/** Warms a module's page chunk and list queries ahead of a visit. */
export function prefetchModule(module: ModuleManifest, can: CanSentence): void {
	preloadView(module);
	for (const { query } of readableQueries(module, can)) prefetch(query, {});
}

/** Resolves once a module warmed by {@link prefetchModule} can show its first
 *  view: its chunk and list queries have each arrived or failed. */
export async function whenModuleReady(
	module: ModuleManifest,
	can: CanSentence,
	onChunkSettled?: () => void
): Promise<void> {
	await Promise.allSettled([
		module.view.preload().finally(() => onChunkSettled?.()),
		...readableQueries(module, can).map(({ query }) =>
			whenAnswered(query, {})
		),
	]);
}

/** The module whose page an entity descriptor deep-links into. */
export function descriptorModule(desc: {
	route: string;
}): ModuleManifest | undefined {
	return modules.find((entry) => entry.path === desc.route);
}
