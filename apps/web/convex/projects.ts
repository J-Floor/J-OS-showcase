import { invariant } from "@j-os/result";
import { asyncMap } from "convex-helpers";
import { v } from "convex/values";
import { err, ok, type Result } from "neverthrow";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { entityKey } from "./lib/activity/entry.ts";
import { fieldChanges, updateDetails } from "./lib/activity/fieldEdits.ts";
import { logActivity } from "./lib/activity/log.ts";
import { authorizeEdit } from "./lib/authGuard.ts";
import { isActiveBoardLevel } from "./lib/derive.ts";
import { presentFields } from "./lib/docPatch.ts";
import type { InputError } from "./lib/errors/input.ts";
import type { TasksError } from "./lib/errors/tasks.ts";
import { can, internalMutation } from "./lib/functions.ts";
import { nameOf } from "./lib/names.ts";
import { checkPersonReference } from "./lib/peopleRefs.ts";
import { readOnce } from "./lib/readOnce.ts";
import { unwrap } from "./lib/result.ts";
import {
	checkLength,
	clearable,
	normalizeText,
	NAME_MAX,
	requiredText,
	TEXT_MAX,
} from "./lib/validate.ts";
import { notify } from "./notify/notify.ts";
import { projectFields } from "./schema.ts";

const BATCH_SIZE = 200;

function checkDateOrder(
	start?: number | null,
	end?: number | null
): Result<void, InputError> {
	return start !== undefined &&
		start !== null &&
		end !== undefined &&
		end !== null &&
		start > end
		? err({ type: "ProjectDatesOutOfOrder" })
		: ok();
}

/** A leader this write sets must be a board member or admin with access
 *  now. Clearing, or keeping the current leader, is not re-checked. */
async function checkNewLeader(
	context: QueryCtx,
	before: Id<"people"> | undefined,
	after: Id<"people"> | null | undefined,
	now: number
): Promise<Result<void, TasksError>> {
	if (after === undefined || after === null || after === before) return ok();
	const checked = await checkPersonReference<TasksError>(
		context,
		after,
		{ now, isEligible: isActiveBoardLevel },
		{ type: "LeaderNotEligible" }
	);
	return checked.isErr() ? err(checked.error) : ok();
}

// Notify a newly-assigned project lead (skipping the actor assigning
// themselves). `prevLeaderId` is undefined on create.
async function notifyNewProjectLeader(
	context: MutationCtx,
	{
		projectId,
		projectName,
		prevLeaderId,
		nextLeaderId,
		actorId,
	}: {
		projectId: Id<"projects">;
		projectName: string;
		prevLeaderId: Id<"people"> | undefined;
		nextLeaderId: Id<"people"> | null | undefined;
		actorId: Id<"people">;
	}
): Promise<void> {
	if (
		!nextLeaderId ||
		nextLeaderId === prevLeaderId ||
		nextLeaderId === actorId
	)
		return;
	await notify(context, "projectAssigned", {
		leaderId: nextLeaderId,
		projectId,
		projectName,
	});
}

/** A project with its leader's display name, when the leader's row exists. */
export type ProjectRow = Doc<"projects"> & { leaderName?: string };

// Core members can view and manage the Projects timeline
// (create/update/remove) alongside the board.
export const list = can("view")
	.the("Tasks")
	.viaCli({
		command: "projects.list",
		entity: "project",
		done: "listed",
		action: "list",
		target: "none",
		describe: "List every project with its leader's name.",
		whenToUse:
			"Use when the board asks what projects are running or who leads each one, or before creating a task that should join a project.",
		row: { label: "name", facts: ["leaderName", "startDate"] },
	})
	.asQuery({
		args: {},
		handler: async (context): Promise<ProjectRow[]> => {
			const projects = await context.db.query("projects").collect();
			const readers = readOnce(context);
			return asyncMap(projects, async (project) => {
				const leaderName = await nameOf(readers, project.leaderId);
				return {
					...project,
					...(leaderName !== undefined && { leaderName }),
				};
			});
		},
	});

export const create = can("manage")
	.the("Tasks")
	.viaCli({
		command: "projects.create",
		entity: "project",
		done: "created",
		action: "create",
		target: "result",
		describe:
			"Create a project with an optional leader, dates and description.",
		whenToUse:
			"Use when a piece of board work spans several tasks and needs one project to group them. For a single task, use tasks create. J floor tells the leader when someone else names them.",
		approval: ["notify"],
		notified: "the project lead",
		next: ["tasks.create", "projects.list"],
	})
	.asMutation({
		args: {
			...projectFields,
			description: clearable(v.string()),
			leaderId: clearable(v.id("people")),
			startDate: clearable(v.number()),
			endDate: clearable(v.number()),
		},
		handler: async (context, args) => {
			const {
				name: rawName,
				description: rawDescription,
				...optional
			} = args;
			const name = unwrap(
				requiredText<InputError>(rawName, {
					type: "ProjectNameRequired",
				})
			);
			const description = normalizeText(rawDescription);
			unwrap(checkLength(name, NAME_MAX));
			unwrap(checkLength(description ?? undefined, TEXT_MAX));
			unwrap(checkDateOrder(args.startDate, args.endDate));
			unwrap(
				await checkNewLeader(
					context,
					undefined,
					args.leaderId,
					Date.now()
				)
			);
			const id = await context.db.insert("projects", {
				name,
				...presentFields({ ...optional, description }),
				createdBy: context.viewer._id,
			});
			await logActivity(context, {
				kind: "project.created",
				actorId: context.viewer._id,
				entity: entityKey("projects", id),
				label: name,
				details: { type: "none" },
			});
			await notifyNewProjectLeader(context, {
				projectId: id,
				projectName: name,
				prevLeaderId: undefined,
				nextLeaderId: args.leaderId,
				actorId: context.viewer._id,
			});
			return id;
		},
	});

export const update = can("manage")
	.the("Tasks")
	.viaCli({
		command: "projects.update",
		entity: "project",
		done: "updated",
		action: "update",
		target: "id",
		describe: "Change a project's name, description, leader or dates.",
		whenToUse:
			"Use when a project's lead changes, its dates move, or its name or description needs correcting. J floor tells a new leader when someone else assigns them.",
		approval: ["notify"],
		notified: "the project lead",
	})
	.asMutation({
		args: {
			id: v.id("projects"),
			name: v.optional(v.string()),
			description: clearable(v.string()),
			leaderId: clearable(v.id("people")),
			startDate: clearable(v.number()),
			endDate: clearable(v.number()),
		},
		handler: async (context, { id, ...patch }) => {
			const { clean } = authorizeEdit(patch, "name");
			// Validate the resulting start/end ordering (a patch may set only one).
			const existing = await context.db.get(id);
			invariant(existing, "Project not found");
			const start = (
				"startDate" in clean ? clean.startDate : existing.startDate
			) as number | undefined;
			const end = (
				"endDate" in clean ? clean.endDate : existing.endDate
			) as number | undefined;
			unwrap(checkDateOrder(start, end));
			unwrap(
				await checkNewLeader(
					context,
					existing.leaderId,
					patch.leaderId,
					Date.now()
				)
			);
			await context.db.patch(id, clean);
			const edits = fieldChanges("projects", existing, clean);
			if (edits.length > 0)
				await logActivity(context, {
					kind: "project.updated",
					actorId: context.viewer._id,
					entity: entityKey("projects", id),
					label: (clean.name as string | undefined) ?? existing.name,
					details: updateDetails(edits),
				});
			if (patch.leaderId !== undefined) {
				await notifyNewProjectLeader(context, {
					projectId: id,
					projectName:
						(clean.name as string | undefined) ?? existing.name,
					prevLeaderId: existing.leaderId,
					nextLeaderId: clean.leaderId as Id<"people"> | undefined,
					actorId: context.viewer._id,
				});
			}
			return null;
		},
	});

export const remove = can("manage")
	.the("Tasks")
	.viaCli({
		command: "projects.remove",
		entity: "project",
		done: "removed",
		action: "delete",
		target: "id",
		describe:
			"Delete a project. Its tasks stay on the board, detached from it.",
		whenToUse:
			"Use when the board retires a project for good. The tasks are kept, not deleted; to delete tasks too, use tasks remove-many.",
		approval: ["delete"],
		next: ["projects.list"],
	})
	.asMutation({
		args: { id: v.id("projects") },
		handler: async (context, { id }): Promise<null> => {
			// A second click or tab finds it gone and does nothing: the first
			// remove already queued the detach.
			const project = await context.db.get(id);
			if (project) {
				// The project goes first, so it leaves the list at once. Its tasks
				// are detached after, in bounded batches; until then a card's
				// projectId matches no project, which the tasks UI shows as none.
				await context.db.delete(id);
				await logActivity(context, {
					kind: "project.removed",
					actorId: context.viewer._id,
					entity: entityKey("projects", id),
					label: project.name,
					details: { type: "none" },
				});
				await context.scheduler.runAfter(
					0,
					internal.projects.detachProjectTasks,
					{ projectId: id }
				);
			}
			return null;
		},
	});

/**
 * Bounded batch detach of one project's tasks over the `by_project` index.
 * Reschedules itself while a batch comes back full. It converges because
 * clearing `projectId` takes each task out of the range it reads.
 * Not logged: this is the cascade of `project.removed`, which already records the act.
 */
export const detachProjectTasks = internalMutation({
	args: { projectId: v.id("projects") },
	handler: async (context, { projectId }): Promise<null> => {
		const tasks = await context.db
			.query("tasks")
			.withIndex("by_project", (range) =>
				range.eq("projectId", projectId)
			)
			.take(BATCH_SIZE);
		for (const task of tasks) {
			await context.db.patch(task._id, { projectId: undefined });
		}
		if (tasks.length === BATCH_SIZE) {
			await context.scheduler.runAfter(
				0,
				internal.projects.detachProjectTasks,
				{ projectId }
			);
		}
		return null;
	},
});
