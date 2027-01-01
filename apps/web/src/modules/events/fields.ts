import { defineFields } from "@j-os/design-system";

import { ICONS } from "../../shared/icons.ts";

/** An event's fields shown both by its table and its sheet. */
export const eventFields = defineFields({
	name: { label: "Name", icon: ICONS.name },
	startsAt: { label: "Starts", icon: ICONS.start },
	endsAt: { label: "Ends", icon: ICONS.end },
	location: { label: "Location", icon: ICONS.location },
	description: { label: "Description", icon: ICONS.description },
	link: { label: "Link", icon: ICONS.link },
	picture: { label: "Picture", icon: ICONS.picture },
	showOnTv: { label: "Show on TV", icon: ICONS.space },
	tvUntil: { label: "Show until", icon: ICONS.date },
	showOnWebsite: { label: "Show on website", icon: ICONS.website },
	tvStatus: { label: "TV status", icon: ICONS.status },
});
