/* oxlint-disable max-lines -- the What's New entries are one cohesive list the view reads whole; splitting it by date scatters it */
import type { AppAbility, Permission } from "../../lib/ability.tsx";

/**
 * The app's user-facing version and its changelog, newest entry first.
 *
 * `APP_VERSION` is derived from the top entry, so shipping a release is one edit:
 * prepend an entry. {@link WhatsNew} shows everything newer than the version a
 * person last acknowledged — so a user who skips a release still sees its notes
 * folded into the next dialog. Only features belong here, not improvements.
 */
type ChangeItem = {
	text: string;
	/** The ability a viewer needs to see this item; none means everyone. */
	audience?: Permission;
};

export type ChangeEntry = {
	version: string;
	title: string;
	items: ChangeItem[];
};

/** Who may edit the space's Wi-Fi and read its door log: the board. */
const SPACE_MANAGERS = { action: "manage", subject: "Space" } as const;
/** Who may manage the roster, including a person's data: the board. */
const ROSTER_MANAGERS = { action: "manage", subject: "Members" } as const;
/** Who sees the board's triage console and its insights. */
const CONSOLE_VIEWERS = { action: "view", subject: "Applications" } as const;
/** Who decides on the chat bot's suggestions: the board. */
const CHAT_MANAGERS = { action: "manage", subject: "Applications" } as const;
/** Who sees the bell and the notifications sheet: every community tier. */
const NOTIFICATION_VIEWERS = {
	action: "view",
	subject: "Notifications",
} as const;
/** Who sees the Events module: every community tier. */
const EVENT_VIEWERS = { action: "view", subject: "Events" } as const;
/** Who sees the space's Wi-Fi and house rules: every community tier. */
const SPACE_INFO_VIEWERS = { action: "view", subject: "SpaceInfo" } as const;
/** Who can open a person's signed agreement from the rosters: the board. */
const AGREEMENT_VIEWERS = { action: "view", subject: "Members" } as const;
/** Who sees the Inventory module: the board. */
const INVENTORY_VIEWERS = { action: "view", subject: "Inventory" } as const;
/** Who sees the Analytics module: the board. */
const ANALYTICS_VIEWERS = { action: "view", subject: "Analytics" } as const;
/** Who sees the Perks module and may request a perk: every community tier. */
const PERK_VIEWERS = { action: "view", subject: "Perks" } as const;
/** Who tracks perk requests: the board. */
const PERK_MANAGERS = { action: "manage", subject: "Perks" } as const;

/** Who creates and edits events: the board. */
const EVENT_MANAGERS = { action: "manage", subject: "Events" } as const;
/** Who uses the jfloor CLI to act on the board from a terminal: the board. */
const CLI_MANAGERS = { action: "manage", subject: "Cli" } as const;
/** Who sees the Log module: the board. */
const LOG_VIEWERS = { action: "view", subject: "Log" } as const;

export const CHANGELOG: ChangeEntry[] = [
	{
		version: "1.29",
		title: "Editable suggestion types & partner event locations",
		items: [
			{
				text: "You can now switch a pending chat suggestion's type (Event, Opinion, or Congrats) directly in the review sheet, and your corrections feed back into nightly extraction.",
				audience: CHAT_MANAGERS,
			},
			{
				text: "Events now have an optional off-site Location (defaulting to J floor) that shows on event details, TV slides, and the public website.",
				audience: EVENT_MANAGERS,
			},
		],
	},
	{
		version: "1.28",
		title: "Scheduled jobs in the log",
		items: [
			{
				text: "The System log now shows every scheduled job: what it did, and whether it failed. The chat bot's nightly run is there too.",
				audience: LOG_VIEWERS,
			},
		],
	},
	{
		version: "1.27",
		title: "Zurich, live",
		items: [
			{
				text: "The app now shows the weather outside, and dresses up for Fasnacht, Easter, Sechseläuten, 1 August and more. The theme button turns it off.",
			},
		],
	},
	{
		version: "1.26",
		title: "Christmas",
		items: [
			{
				text: "It is snowing: a Christmas theme with lights and music, until 6 January. The theme button turns it off.",
			},
		],
	},
	{
		version: "1.25",
		title: "Congrats on the TV",
		items: [
			{
				text: "Congrats from the chat become TV slides, and event suggestions bring their picture and sign-up link.",
				audience: CHAT_MANAGERS,
			},
		],
	},
	{
		version: "1.24",
		title: "Opinions on the TV",
		items: [
			{
				text: "Opinions from the chat become TV slides. Pick the replies to show.",
				audience: CHAT_MANAGERS,
			},
		],
	},
	{
		version: "1.23",
		title: "Lock batteries",
		items: [
			{
				text: "Space diagnostics show each door lock's battery, and the board gets an alert when one runs low.",
				audience: SPACE_MANAGERS,
			},
		],
	},
	{
		version: "1.22",
		title: "Board work from the terminal",
		items: [
			{
				text: "Board members can let their coding agent manage J floor from the terminal with the jfloor CLI.",
				audience: CLI_MANAGERS,
			},
		],
	},
	{
		version: "1.21",
		title: "App versions",
		items: [
			{
				text: "Analytics: see which versions of the app people still run, under App views.",
				audience: ANALYTICS_VIEWERS,
			},
		],
	},
	{
		version: "1.20",
		title: "One log",
		items: [
			{
				text: "Every change in the app now shows up in one log, under Log in the menu. Each person, perk, event, item, task and slide has its own log, and every page's menu opens its part of the log.",
				audience: LOG_VIEWERS,
			},
		],
	},
	{
		version: "1.19",
		title: "Admins host guests",
		items: [
			{
				text: "Admins can host guests.",
				audience: ROSTER_MANAGERS,
			},
		],
	},
	{
		version: "1.18",
		title: "Suggestions from the chat",
		items: [
			{
				text: "From the chat: review events, founder milestones and discussions found in the group chat, and turn events into real ones in one click.",
				audience: CONSOLE_VIEWERS,
			},
		],
	},
	{
		version: "1.17",
		title: "Safe links",
		items: [
			{
				text: "Links in events, perks, tasks, projects and profiles now open with one click. The app warns you before you open a link Google flags as unsafe.",
				audience: EVENT_VIEWERS,
			},
		],
	},
	{
		version: "1.16",
		title: "Events on the website",
		items: [
			{
				text: "Publish an event on the public website with the Show on website checkbox.",
				audience: EVENT_MANAGERS,
			},
		],
	},
	{
		version: "1.15",
		title: "App analytics",
		items: [
			{
				text: "Analytics: see how many people view each page, event and perk.",
				audience: ANALYTICS_VIEWERS,
			},
		],
	},
	{
		version: "1.14",
		title: "TV slide order and cleanup",
		items: [
			{
				text: "Drag slides into any order in Space → TV, and give an event's slide its own delay. Slides the app makes for events are marked Auto-generated.",
				audience: SPACE_MANAGERS,
			},
			{
				text: "Remove a revoked TV from the TV list once you no longer need it listed.",
				audience: SPACE_MANAGERS,
			},
		],
	},
	{
		version: "1.13",
		title: "TV screen schedule",
		items: [
			{
				text: "Set when each TV turns its screen on and off. In Space → TV, pick Schedule for a TV and choose, for each weekday, always on, set hours, or closed.",
				audience: SPACE_MANAGERS,
			},
		],
	},
	{
		version: "1.12",
		title: "Event sign-up links",
		items: [
			{
				text: "Add a Link to an event, such as its registration page. The QR code on the event's TV slide opens it, and an event without a link has no QR.",
				audience: EVENT_MANAGERS,
			},
		],
	},
	{
		version: "1.11",
		title: "Events on the TV",
		items: [
			{
				text: "Put an event on the space TV: switch on Show on TV in the event. The TV gets a slide with its picture, times, description and a QR code to sign up. It says Coming up, then Happening now, then Past event, and goes after the Show until date.",
				audience: EVENT_MANAGERS,
			},
		],
	},
	{
		version: "1.10",
		title: "TV packs",
		items: [
			{
				text: "Upload a TV pack in Space → TV: a zip with config.xml, its slides and their files. You can also edit config.xml there or download the current pack.",
				audience: SPACE_MANAGERS,
			},
		],
	},
	{
		version: "1.9",
		title: "Space TV",
		items: [
			{
				text: "Show a slideshow on the space TV: add images or HTML slides in Space → TV, then pair the TV by scanning its QR code.",
				audience: SPACE_MANAGERS,
			},
		],
	},
	{
		version: "1.8",
		title: "Website traffic",
		items: [
			{
				text: "See thejfloor.com traffic in the new Website page: views, visits, pages, referrers, countries and devices.",
				audience: ANALYTICS_VIEWERS,
			},
		],
	},
	{
		version: "1.7",
		title: "Theme follows your device",
		items: [
			{
				text: "Follow your device's light or dark mode: the theme button cycles System, Light and Dark.",
			},
		],
	},
	{
		version: "1.6",
		title: "Perk request cards",
		items: [
			{
				text: "Track every perk request on its own card, with its history.",
				audience: PERK_MANAGERS,
			},
		],
	},
	{
		version: "1.5",
		title: "Perk notifications",
		items: [
			{
				text: "Get told when a perk is added, when your request is answered, and a week before a perk ends.",
				audience: PERK_VIEWERS,
			},
		],
	},
	{
		version: "1.4",
		title: "Partner perks",
		items: [
			{
				text: "Browse partner perks and request one from the app.",
				audience: PERK_VIEWERS,
			},
			{
				text: "Track perk requests from requested to granted.",
				audience: PERK_MANAGERS,
			},
		],
	},
	{
		version: "1.3",
		title: "Doors, notifications & the phone app",
		items: [
			{
				text: "Open the doors from the app, and see when the upstairs door is already unlocked.",
			},
			{ text: "Install J floor on your phone as an app." },
			{
				text: "Notifications on your phone, with email as a fallback. Switch them on or off per device, and find past notifications under the bell.",
				audience: NOTIFICATION_VIEWERS,
			},
			{
				text: "House rules are searchable.",
				audience: SPACE_INFO_VIEWERS,
			},
			{
				text: "Events now have a start and an end time.",
				audience: EVENT_VIEWERS,
			},
			{ text: "A My profile tab.", audience: ROSTER_MANAGERS },
			{
				text: "Door history per person, and the whole door log, in Space.",
				audience: SPACE_MANAGERS,
			},
			{
				text: "Attendance in Community Insights, and an email when the people counter goes offline.",
				audience: CONSOLE_VIEWERS,
			},
			{
				text: "Print the inventory list on letterhead.",
				audience: INVENTORY_VIEWERS,
			},
			{
				text: "Print signed agreements on letterhead.",
				audience: AGREEMENT_VIEWERS,
			},
			{ text: "Edit the Wi-Fi details.", audience: SPACE_MANAGERS },
			{
				text: "Export or erase a person's data on request.",
				audience: ROSTER_MANAGERS,
			},
			{ text: "A staff role.", audience: ROSTER_MANAGERS },
		],
	},
	{
		version: "1.2",
		title: "Events, visitors & inventory",
		items: [
			{
				text: "Events: create an event, then share a QR or link — visitors register themselves in seconds, and you can see who's coming.",
				audience: EVENT_VIEWERS,
			},
			{
				text: "Visitor sign-in: guests enter their name and email, confirm by email, and get the Wi-Fi — no account, just that one page.",
			},
			{
				text: "One Wi-Fi network — “J floor” — shown right in the space.",
				audience: SPACE_INFO_VIEWERS,
			},
			{
				text: "Inventory (board & admin): track gear by item, type and category, with a scannable QR on every item.",
				audience: INVENTORY_VIEWERS,
			},
			{
				text: "Search everything: the command palette now finds people, tasks, events and inventory items — press Enter to open any of them.",
			},
			{
				text: "Shareable links: opening an event, task, project or inventory item puts it in the URL, so you can send someone straight to it.",
			},
		],
	},
	{
		version: "1.1",
		title: "Keyboard-first triage",
		items: [
			{
				text: "Keyboard shortcut: hold Alt to see all the keybindings for instant productivity.",
			},
			{
				text: "New Community Insights tab — the health of the whole roster at a glance.",
				audience: CONSOLE_VIEWERS,
			},
			{
				text: "Board notes are an attributed thread now — who wrote what, and when.",
				audience: CONSOLE_VIEWERS,
			},
			{
				text: 'Richer rosters: venture details on every tab and a working "hosted by" filter.',
				audience: CONSOLE_VIEWERS,
			},
		],
	},
];

/** The current version — the newest changelog entry. */
export const APP_VERSION = CHANGELOG[0].version;

/**
 * Whether `version` is strictly newer than the last-seen one. A `null` seen
 * (never acknowledged) counts everything as new. Compared field by field as
 * integers so "1.10" beats "1.9".
 */
export function isNewer(version: string, seen: string | null): boolean {
	if (seen === null) return true;
	const versionParts = version.split(".").map(Number);
	const seenParts = seen.split(".").map(Number);
	for (
		let index = 0;
		index < Math.max(versionParts.length, seenParts.length);
		index++
	) {
		const versionPart = versionParts[index] ?? 0;
		const seenPart = seenParts[index] ?? 0;
		if (versionPart !== seenPart) return versionPart > seenPart;
	}
	return false;
}

/**
 * The notes a viewer should see: versions newer than `seen`, each with only
 * the items `ability` allows, and versions left with no item dropped.
 */
export function visibleNotes(
	entries: ChangeEntry[],
	seen: string | null,
	ability: AppAbility
): ChangeEntry[] {
	return entries
		.filter((entry) => isNewer(entry.version, seen))
		.map((entry) => ({
			...entry,
			items: entry.items.filter(
				(item) =>
					!item.audience ||
					ability.can(item.audience.action, item.audience.subject)
			),
		}))
		.filter((entry) => entry.items.length > 0);
}
