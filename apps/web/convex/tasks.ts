import { asyncMap } from "convex-helpers";
import { v } from "convex/values";
import { err, ok, type Result } from "neverthrow";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { entityKey, type EntityKey } from "./lib/activity/entry.ts";
import { fieldChanges, updateDetails } from "./lib/activity/fieldEdits.ts";
import { logActivity } from "./lib/activity/log.ts";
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

/** A task's `related` key when it has a project; absent otherwise. */
function projectRelated(projectId: Id<"projects"> | null | undefined): {
	related?: EntityKey<"projects">;
} {
	return projectId ? { related: entityKey("projects", projectId) } : {};
}

/** One `task.updated` row for a write to a task read as `before`. Nothing is
 *  logged when no field changed. `after` is the patch handed to `db.patch`. */
async function logTaskUpdate(
	context: MutationCtx,
	actorId: Id<"people">,
	before: Doc<"tasks">,
	after: Record<string, unknown>
): Promise<void> {
	const edits = fieldChanges("tasks", before, after);
	if (edits.length === 0) return;
	// A move logs the new project; a clear logs the old one, so its history shows the task leaving.
	const projectId =
		(after.projectId as Id<"projects"> | undefined) ?? before.projectId;
	await logActivity(context, {
		kind: "task.updated",
		actorId,
		entity: entityKey("tasks", before._id),
		...projectRelated(projectId),
		label: (after.title as string | undefined) ?? before.title,
		details: updateDetails(edits),
	});
}

/** A task with the names of its assignees that still exist, in `assigneeIds`
 *  order. An assignee whose row is gone is left out, so the names are not
 *  index-aligned with `assigneeIds`. */
export type TaskRow = Doc<"tasks"> & { assigneeNames: string[] };

export const list = can("view")
	.the("Tasks")
	.viaCli({
		command: "tasks.list",
		entity: "task",
		done: "listed",
		action: "list",
		target: "none",
		describe: "List every board task with the names of its assignees.",
		whenToUse:
			"Use when the board asks what tasks are open, who owns what, or what a project still has to do.",
		row: { label: "title", facts: ["status", "dueDate", "assigneeNames"] },
	})
	.asQuery({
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
	.viaCli({
		command: "tasks.create",
		entity: "task",
		done: "created",
		action: "create",
		target: "result",
		defaults: { status: "backlog" },
		describe:
			"Create a board task with its status, assignees, project and due date.",
		whenToUse:
			"Use when work comes up in a meeting, an email, a WhatsApp thread or a call and someone must own it. J floor tells each new assignee other than the caller. For a group of tasks under one goal, use projects create.",
		approval: ["notify"],
		notified: "the assignee",
		next: ["tasks.list"],
	})
	.asMutation({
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
			await logActivity(context, {
				kind: "task.created",
				actorId: context.viewer._id,
				entity: entityKey("tasks", id),
				...projectRelated(args.projectId),
				label: title,
				details: { type: "none" },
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
	.viaCli({
		command: "tasks.update",
		entity: "task",
		done: "updated",
		action: "update",
		target: "id",
		describe:
			"Change a task's title, description, status, assignees, project or due date.",
		whenToUse:
			"Use when a task's owner, status, due date or wording changes. J floor tells each newly added assignee other than the caller.",
		approval: ["notify"],
		notified: "the assignee",
	})
	.asMutation({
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
			await logTaskUpdate(context, context.viewer._id, prior, clean);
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
	.viaCli({
		command: "tasks.remove",
		entity: "task",
		done: "removed",
		action: "delete",
		target: "id",
		describe: "Delete one board task.",
		whenToUse:
			"Use when a task is no longer needed and should leave the board. To change a task's status instead, use tasks update.",
		approval: ["delete"],
		next: ["tasks.list"],
	})
	.asMutation({
		args: { id: v.id("tasks") },
		handler: async (context, { id }) => {
			// Read first: the title and project are gone once the row is deleted.
			const task = await context.db.get(id);
			if (task) {
				await context.db.delete(id);
				await logActivity(context, {
					kind: "task.removed",
					actorId: context.viewer._id,
					entity: entityKey("tasks", id),
					...projectRelated(task.projectId),
					label: task.title,
					details: { type: "none" },
				});
			}
			return null;
		},
	});

/** Moves several tasks to one status, all or none: every task is read before
 *  the first write. The client splits a larger selection into calls of at
 *  most TASK_BATCH_MAX. */
export const updateMany = can("manage")
	.the("Tasks")
	.viaCli({
		command: "tasks.update-many",
		entity: "task",
		done: "updated",
		action: "update",
		target: "ids",
		describe: "Move several board tasks to one status, all or none.",
		whenToUse:
			"Use when the board moves a batch of tasks together, such as closing out a set of finished work. For one task, use tasks update.",
		approval: [],
	})
	.asMutation({
		args: { ids: v.array(v.id("tasks")), status: taskStatus },
		handler: async (context, { ids, status }) => {
			unwrap(checkBatch(ids, TASK_BATCH_MAX));
			const tasks = await asyncMap(ids, (id) => context.db.get(id));
			const found = tasks.filter(
				(task): task is Doc<"tasks"> => task !== null
			);
			if (found.length !== ids.length) refuse({ type: "TaskNotFound" });
			for (const task of found) {
				await context.db.patch(task._id, { status });
				await logTaskUpdate(context, context.viewer._id, task, {
					status,
				});
			}
			return null;
		},
	});

/** Deletes several tasks at once. A task already gone is skipped, as a
 *  second click on a single delete would find it gone. */
export const removeMany = can("manage")
	.the("Tasks")
	.viaCli({
		command: "tasks.remove-many",
		entity: "task",
		done: "removed",
		action: "delete",
		target: "ids",
		describe:
			"Delete several board tasks in one call, up to the batch limit.",
		whenToUse:
			"Use when the board clears a batch of tasks at once. For one task, use tasks remove.",
		approval: ["delete"],
		next: ["tasks.list"],
	})
	.asMutation({
		args: { ids: v.array(v.id("tasks")) },
		handler: async (context, { ids }) => {
			unwrap(checkBatch(ids, TASK_BATCH_MAX));
			const tasks = await asyncMap(ids, (id) => context.db.get(id));
			for (const task of tasks) {
				if (task === null) continue;
				await context.db.delete(task._id);
				await logActivity(context, {
					kind: "task.removed",
					actorId: context.viewer._id,
					entity: entityKey("tasks", task._id),
					...projectRelated(task.projectId),
					label: task.title,
					details: { type: "none" },
				});
			}
			return null;
		},
	});
