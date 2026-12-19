import { v } from "convex/values";

import { boardDoorAlert } from "../../emails/generated/boardDoorAlert.ts";
import {
	doorDiagnosticsUrl,
	emailUrls,
	manageNotificationsUrl,
} from "../../emails/urls.ts";
import { boardIds } from "../audience.ts";
import { defineKind } from "../types.ts";

/**
 * The door fault the board hears about: a lock that stopped working, has a low
 * battery or is fine again (the 10-minute poll). Whether to send at all is
 * decided by `opsAlerts.claim` at the caller; this only says it. `tag` is the
 * locks' opsAlerts keys. A later alert about exactly the same locks replaces
 * the older one on the device; one that covered several locks at once stays
 * until it is dismissed.
 */
export const doorAlert = defineKind({
	category: "doors",
	delivery: "urgent",
	payload: v.object({
		headline: v.string(),
		detail: v.string(),
		consequence: v.string(),
		tag: v.string(),
	}),
	audience: (context) => boardIds(context),
	push: ({ headline, consequence, tag }) => ({
		title: headline,
		body: consequence,
		url: doorDiagnosticsUrl(),
		tag,
	}),
	email: ({ headline, detail, consequence }) => {
		const { html, text } = boardDoorAlert({
			headline,
			detail,
			consequence,
			diagnosticsUrl: doorDiagnosticsUrl(),
			manageUrl: manageNotificationsUrl(),
			logoUrl: emailUrls().logoUrl,
		});
		return { subject: `J floor doors: ${headline}`, html, text };
	},
});
