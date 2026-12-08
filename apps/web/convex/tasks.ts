import { asyncMap } from "convex-helpers";
import { v } from "convex/values";
import { err, ok, type Result } from "neverthrow";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { authorizeEdit } from "./lib/authGuard.ts";
import { TASK_BATCH_MAX } from "./lib/constants.ts";
import { isActiveBoardLevel } from "./lib/derive.ts";
import { presentFields } from "./lib/docPatch.ts";
import type { InputError } from "./lib/errors/input.ts";
import type { TasksError } from "./lib/errors/tasks.ts";
import { can } from "./lib/functions.ts";
import { nameOf } from "./lib/names.ts";
import { checkPersonReference } from "./lib/peopleRefs.ts";
import { readOnce } from "./lib/readOnce.ts";
import { getOrRefuse, refuse, unwrap } from "./lib/result.ts";
import {
	checkBatch,
	checkLength,
	clearable,
	normalizeText,
	NAME_MAX,
	requiredText,
	TEXT_MAX,
} from "./lib/validate.ts";
import { notify } from "./notify/notify.ts";
import { taskStatus } from "./schema.ts";

/** Every id `after` adds to `before` must be a board member or admin with
 *  access now. Ids already on the task are not re-checked, so a task whose
 *  assignee has since left still saves. */
async function checkNewAssignees(
	context: QueryCtx,
	before: readonly Id<"people">[],
	after: readonly Id<"people">[],
	now: number
): Promise<Result<void, TasksError>> {
	const had = new Set<string>(before);
	for (const assigneeId of after) {
		if (had.has(assigneeId)) continue;
		const checked = await checkPersonReference<TasksError>(
			context,
			assigneeId,
			{ now, isEligible: isActiveBoardLevel },
			{ type: "AssigneeNotEligible" }
		);
		if (checked.isErr()) return err(checked.error);
	}
	return ok();
}

// Notify everyone newly added to a task's assignees (skipping the actor, who
// doesn't need to be told about their own action).
async function notifyNewTaskAssignees(
	context: MutationCtx,
	{
		taskId,
		title,
		before,
		after,
		actorId,
	}: {
		taskId: Id<"tasks">;
		title: string;
		before: readonly Id<"people">[];
		after: readonly Id<"people">[];
		actorId: Id<"people">;
	}
): Promise<void> {
	const had = new Set<string>(before);
	for (const assigneeId of after) {
		if (had.has(assigneeId) || assigneeId === actorId) continue;
		await notify(context, "taskAssigned", {
			assigneeId,
			taskId,
			taskTitle: title,
		});
	}
}

/** A task with the names of its assignees that still exist, in `assigneeIds`
 *  order. An assignee whose row is gone is left out, so the names are not
 *  index-aligned with `assigneeIds`. */
export type TaskRow = Doc<"tasks"> & { assigneeNames: string[] };

export const list = can("view")
	.the("Tasks")
	.query({
		args: {},
		handler: async (context): Promise<TaskRow[]> => {
			// Core members can view and manage the Tasks board
			// (create/update/remove) alongside the board.
			const tasks = await context.db.query("tasks").collect();
			const readers = readOnce(context);
			return asyncMap(tasks, async (task) => {
				const names = await asyncMap(task.assigneeIds, (id) =>
					nameOf(readers, id)
				);
				return {
					...task,
					assigneeNames: names.filter(
						(name): name is string => name !== undefined
					),
				};
			});
		},
	});

/** The task fields both create and update take; only the title differs. */
const TASK_FIELD_ARGS = {
	description: clearable(v.string()),
	status: v.optional(taskStatus),
	assigneeIds: v.optional(v.array(v.id("people"))),
	projectId: clearable(v.id("projects")),
	dueDate: clearable(v.number()),
};

export const create = can("manage")
	.the("Tasks")
	.mutation({
		args: { title: v.string(), ...TASK_FIELD_ARGS },
		handler: async (context, args) => {
			const title = unwrap(
				requiredText<InputError>(args.title, {
					type: "TaskTitleRequired",
				})
			);
			const description = normalizeText(args.description);
			unwrap(checkLength(title, NAME_MAX));
			unwrap(checkLength(description ?? undefined, TEXT_MAX));
			unwrap(
				await checkNewAssignees(
					context,
					[],
					args.assigneeIds ?? [],
					Date.now()
				)
			);
			const assigneeIds = args.assigneeIds ?? [];
			const id = await context.db.insert("tasks", {
				title,
				...presentFields({ description }),
				status: args.status ?? "backlog",
				assigneeIds,
				...(args.projectId !== undefined &&
					args.projectId !== null && { projectId: args.projectId }),
				...(args.dueDate !== undefined &&
					args.dueDate !== null && { dueDate: args.dueDate }),
				createdBy: context.viewer._id,
			});
			await notifyNewTaskAssignees(context, {
				taskId: id,
				title,
				before: [],
				after: assigneeIds,
				actorId: context.viewer._id,
			});
			return id;
		},
	});

export const update = can("manage")
	.the("Tasks")
	.mutation({
		args: {
			id: v.id("tasks"),
			title: v.optional(v.string()),
			...TASK_FIELD_ARGS,
		},
		handler: async (context, { id, ...patch }) => {
			const { clean } = authorizeEdit(patch, "title");
			// Read the task before any write: the prior assignees decide who is
			// newly added, and a missing task refuses before anything is patched.
			const prior = await getOrRefuse(context.db, id, {
				type: "TaskNotFound",
			});
			if (patch.assigneeIds !== undefined)
				unwrap(
					await checkNewAssignees(
						context,
						prior.assigneeIds,
						patch.assigneeIds,
						Date.now()
					)
				);
			await context.db.patch(id, clean);
			if (patch.assigneeIds !== undefined) {
				await notifyNewTaskAssignees(context, {
					taskId: id,
					title: (clean.title as string | undefined) ?? prior.title,
					before: prior.assigneeIds,
					after: patch.assigneeIds,
					actorId: context.viewer._id,
				});
			}
			return null;
		},
	});

export const remove = can("manage")
	.the("Tasks")
	.mutation({
		args: { id: v.id("tasks") },
		handler: async (context, { id }) => {
			await context.db.delete(id);
			return null;
		},
	});

/** Moves several tasks to one status, all or none: every task is read before
 *  the first write. The client splits a larger selection into calls of at
 *  most TASK_BATCH_MAX. */
export const updateMany = can("manage")
	.the("Tasks")
	.mutation({
		args: { ids: v.array(v.id("tasks")), status: taskStatus },
		handler: async (context, { ids, status }) => {
			unwrap(checkBatch(ids, TASK_BATCH_MAX));
			const tasks = await asyncMap(ids, (id) => context.db.get(id));
			if (tasks.some((task) => task === null))
				refuse({ type: "TaskNotFound" });
			for (const id of ids) await context.db.patch(id, { status });
			return null;
		},
	});

/** Deletes several tasks at once. A task already gone is skipped, as a
 *  second click on a single delete would find it gone. */
export const removeMany = can("manage")
	.the("Tasks")
	.mutation({
		args: { ids: v.array(v.id("tasks")) },
		handler: async (context, { ids }) => {
			unwrap(checkBatch(ids, TASK_BATCH_MAX));
			const tasks = await asyncMap(ids, (id) => context.db.get(id));
			for (const task of tasks)
				if (task !== null) await context.db.delete(task._id);
			return null;
		},
	});
