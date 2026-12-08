import { Badge, type TStatus } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const badgeDemo = defineDemo({
	title: "Badge",
	render: (props) => (
		<Badge status={props.status as TStatus}>{props.label}</Badge>
	),
	controls: {
		status: {
			type: "select",
			options: ["success", "error", "warning", "info", "neutral"],
			default: "neutral",
		},
		label: { type: "text", default: "Outstanding" },
	},
	presets: {
		Compliant: { status: "success", label: "Agreement signed" },
		Outstanding: { status: "error", label: "Agreement outstanding" },
		Onboarding: { status: "warning", label: "Onboarding" },
		PendingReview: { status: "info", label: "Pending review" },
		Expired: { status: "neutral", label: "Expired" },
	},
});
