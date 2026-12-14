// The labels a field reads with: a held call's line, and the entity sheets' rows. One source for
// both, so the approve page and the sheets name a field the same way. A field the map does not name
// reads as its sentence-cased name (`assetTag` reads "Asset tag").

export const FIELD_LABELS = {
	title: "Title",
	description: "Description",
	status: "Status",
	assigneeIds: "Assignees",
	projectId: "Project",
	dueDate: "Due date",
	leaderId: "Leader",
	startDate: "Start",
	endDate: "End",
	startsAtLocal: "Starts",
	endsAtLocal: "Ends",
} as const;
