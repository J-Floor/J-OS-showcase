export type TasksError =
	| { type: "AssigneeNotEligible" }
	| { type: "LeaderNotEligible" }
	| { type: "TaskNotFound" };

export const tasksMessages: Record<TasksError["type"], string> = {
	AssigneeNotEligible:
		"Assignees must be board members or admins with access.",
	LeaderNotEligible:
		"The leader must be a board member or admin with access.",
	TaskNotFound: "That task no longer exists.",
};
