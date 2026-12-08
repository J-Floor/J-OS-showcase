import { useMutation } from "convex-solidjs";
import type { FunctionArgs, FunctionReference } from "convex/server";

import { api } from "../../../../convex/_generated/api";
import type { Id, TableNames } from "../../../../convex/_generated/dataModel";
import { TASK_BATCH_MAX } from "../../../../convex/lib/constants.ts";
import type { BoardLevelPerson } from "../../../../convex/lib/personViews.ts";
import type { ProjectRow } from "../../../../convex/projects.ts";
import type { TaskRow } from "../../../../convex/tasks.ts";
import { call } from "../../../lib/call.ts";
import { callInChunks } from "../../../lib/chunks.ts";
import { useQuery } from "../../../shared/data/useQuery.ts";

export type Task = TaskRow;
export type Project = ProjectRow;
export type Person = BoardLevelPerson;

/** The fields one task edit writes: any subset of what `tasks.update` takes. */
export type TaskPatch = Omit<FunctionArgs<typeof api.tasks.update>, "id">;
/** The fields one project edit writes. */
export type ProjectPatch = Omit<FunctionArgs<typeof api.projects.update>, "id">;

export function useTasks() {
	return useQuery(api.tasks.list, {});
}
export function useProjects() {
	return useQuery(api.projects.list, {});
}
export function useCurrentPerson() {
	return useQuery(api.people.getCurrentPerson, {});
}

type AnyMutation = FunctionReference<"mutation">;
type Mutation<Reference extends AnyMutation> = ReturnType<
	typeof useMutation<Reference>
>;
/** A mutation that removes a row by its id. */
type RemoveMutation<Table extends TableNames> = FunctionReference<
	"mutation",
	"public",
	{ id: Id<Table> }
>;

/** One table's create / update / remove, each a Result: the caller shows a
 *  failure where the action happened. */
function tableActions<
	Table extends TableNames,
	Create extends AnyMutation,
	Update extends AnyMutation,
>(
	create: Mutation<Create>,
	update: Mutation<Update>,
	remove: Mutation<RemoveMutation<Table>>
) {
	return {
		create: (args: FunctionArgs<Create>) =>
			call(create.mutate(args), "Could not create that."),
		update: (args: FunctionArgs<Update>) =>
			call(update.mutate(args), "Could not save that change."),
		remove: (id: Id<Table>) =>
			call(remove.mutate({ id }), "Could not delete that."),
	};
}

export function useTaskActions() {
	return tableActions(
		useMutation(api.tasks.create),
		useMutation(api.tasks.update),
		useMutation(api.tasks.remove)
	);
}

/** The task update mutation, for a keyed save (`createEntityPatch`), which
 *  takes the raw promise: a refusal rejects it. */
export function useTaskUpdate() {
	return useMutation(api.tasks.update);
}

/** The project update mutation, for a keyed save (`createEntityPatch`). */
export function useProjectUpdate() {
	return useMutation(api.projects.update);
}

export function useProjectActions() {
	return tableActions(
		useMutation(api.projects.create),
		useMutation(api.projects.update),
		useMutation(api.projects.remove)
	);
}

/** Several tasks moved or deleted at once, each call all or nothing
 *  (`tasks.updateMany` / `tasks.removeMany`), split at TASK_BATCH_MAX. */
export function useTaskBatchActions() {
	const updateMany = useMutation(api.tasks.updateMany);
	const removeMany = useMutation(api.tasks.removeMany);
	return {
		moveAll: (ids: Id<"tasks">[], status: Task["status"]) =>
			callInChunks(ids, TASK_BATCH_MAX, (chunk) =>
				call(
					updateMany.mutate({ ids: chunk, status }),
					"Could not move those tasks."
				)
			),
		removeAll: (ids: Id<"tasks">[]) =>
			callInChunks(ids, TASK_BATCH_MAX, (chunk) =>
				call(
					removeMany.mutate({ ids: chunk }),
					"Could not delete those tasks."
				)
			),
	};
}

export type TaskActions = ReturnType<typeof useTaskActions>;
export type TaskBatchActions = ReturnType<typeof useTaskBatchActions>;
export type ProjectActions = ReturnType<typeof useProjectActions>;
