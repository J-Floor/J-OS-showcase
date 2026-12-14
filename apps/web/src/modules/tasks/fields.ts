import { defineFields } from "@j-os/design-system";

import { FIELD_LABELS } from "../../../convex/lib/fieldLabels.ts";
import { ICONS } from "../../shared/icons.ts";

/** A task's fields, shared by its card and its sheet so they fly together. */
export const taskFields = defineFields({
	status: { label: FIELD_LABELS.status, icon: ICONS.status },
	assigneeIds: { label: FIELD_LABELS.assigneeIds, icon: ICONS.assignees },
	projectId: { label: FIELD_LABELS.projectId, icon: ICONS.project },
	dueDate: { label: FIELD_LABELS.dueDate, icon: ICONS.date },
});

/** A project's fields, shared by its card and its sheet. */
export const projectFields = defineFields({
	leaderId: { label: FIELD_LABELS.leaderId, icon: ICONS.person },
	startDate: { label: FIELD_LABELS.startDate, icon: ICONS.start },
	endDate: { label: FIELD_LABELS.endDate, icon: ICONS.end },
});
