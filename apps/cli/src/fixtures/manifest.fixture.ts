// Copied from apps/web/convex/cli/manifest.generated.ts (the modules block, verbatim).
// The commands below are hand-written in the shape the web manifest builder emits,
// because the generated file has no commands yet.
import type { CliManifest } from "../manifest.ts";

export const fixtureManifest: CliManifest = {
	version: "b55d58d139aa",
	minCliVersion: "0.1.0",
	modules: [
		{
			id: "agreements",
			describe:
				"Check that a signed agreement matches its sealed record.",
			whenToUse:
				"Use when a signed agreement is disputed, audited, or questioned, and the board needs to confirm the copy is genuine.",
		},
		{
			id: "analytics",
			describe: "Attendance, website traffic and page views.",
			whenToUse:
				"Use when the board asks how many people attend, how the website is doing, or how many page views a period had.",
		},
		{
			id: "applications",
			describe: "Applicants: review the queue, decide, score and undeny.",
			whenToUse:
				"Use when an application arrives by email, a call or a form and the board needs to approve, reject or score the applicant. Once the applicant is already a member, use people.",
		},
		{
			id: "approval",
			describe:
				"Wait for, or inspect, a board member's approval of a held command.",
			whenToUse:
				"Use when a command returned an approval id, or to check whether a board member has approved or denied a held command.",
		},
		{
			id: "events",
			describe:
				"Community events: list, create, update, delete, check in, attendees and pictures.",
			whenToUse:
				"Use when an event is announced in chat, by email or on a call and needs creating, changing, listing or checking people in.",
		},
		{
			id: "guests",
			describe:
				"Guests and hosts: list them, set access and hosts, upgrade to member.",
			whenToUse:
				"Use when a guest needs access or a host assigned, or when a guest becomes a member after a board decision. For members' stage changes, use people.",
		},
		{
			id: "inventory",
			describe: "Inventory categories, item types, items and asset tags.",
			whenToUse:
				"Use when equipment is bought, moved, retired or looked up by its asset tag.",
		},
		{
			id: "links",
			describe: "Links the link-safety check has flagged.",
			whenToUse:
				"Use when a member reports a suspicious link or the board asks which shared links were flagged.",
		},
		{
			id: "log",
			describe:
				"The activity log: who changed what and when, for a person, an entity or a search.",
			whenToUse:
				"Use when the board asks who changed something, when, or what happened to a person, perk, event, item or task.",
		},
		{
			id: "notifications",
			describe:
				"The caller's own notification inbox and alert preferences: list, unread count, mark read and set preferences.",
			whenToUse:
				"Use when the caller wants to know what changed since they last looked, to mark alerts read, or to change which alerts they get.",
		},
		{
			id: "onboarding",
			describe:
				"Onboarding helpers, such as the WhatsApp invite for new members.",
			whenToUse:
				"Use when a new member needs an invite to the community WhatsApp group.",
		},
		{
			id: "people",
			describe:
				"Members and people: list, update, change stage, notes and board steps.",
			whenToUse:
				"Use when a person's details change, their stage moves on, a note is needed, or the board asks who is a member. For a guest becoming a member, use guests.",
		},
		{
			id: "perks",
			describe: "Perks and the requests members make for them.",
			whenToUse:
				"Use when a partner offers or changes a perk by email, WhatsApp or a call, when the board reviews or answers members' perk requests, or when the caller wants a perk for themself. A member's own request is filed by that member in the app, not by the board from the CLI.",
		},
		{
			id: "projects",
			describe: "Projects that group board tasks.",
			whenToUse:
				"Use when a piece of board work spans several tasks and needs a project, with a leader and dates, to group them. For a single piece of work, use tasks.",
		},
		{
			id: "suggestions",
			describe:
				"Suggestions taken from chat: approve, reject, mark done or turn into an event.",
			whenToUse:
				"Use when a chat thread suggests a change or an event and the board needs to act on the suggestion.",
		},
		{
			id: "tasks",
			describe: "Board tasks: list, create, update and remove.",
			whenToUse:
				"Use when work comes up in a meeting, an email, a WhatsApp thread or a call and someone must own it, or when a task's status or owner changes. For work that spans several tasks, use projects.",
		},
	],
	commands: [
		{
			command: "perks.decide",
			describe: "Decide a member's perk request.",
			whenToUse: "Use when the board approves or rejects a perk request.",
			approval: ["access"],
			next: ["perks.list"],
			module: "perks",
			kind: "mutation",
			functionPath: "perks:decideRequest",
			args: {
				type: "object",
				value: {
					requestId: { fieldType: { type: "id", tableName: "perkRequests" }, optional: false },
					approve: { fieldType: { type: "boolean" }, optional: false },
					note: { fieldType: { type: "string" }, optional: true },
				},
			},
		},
		{
			command: "perks.list",
			describe: "List open perk requests.",
			whenToUse: "Use when the board reviews open perk requests.",
			next: ["perks.decide"],
			module: "perks",
			kind: "query",
			functionPath: "perks:listRequests",
			args: {
				type: "object",
				value: {
					limit: { fieldType: { type: "number" }, optional: true },
				},
			},
		},
		{
			command: "people.list",
			describe: "List members.",
			whenToUse: "Use when the board asks who is a member.",
			module: "people",
			kind: "query",
			functionPath: "people:list",
			args: { type: "object", value: {} },
		},
	],
	listCommands: {
		people: ["people.list-members", "guests.list"],
		events: ["events.list"],
		perks: ["perks.list"],
		tasks: ["tasks.list"],
		projects: ["projects.list"],
	},
};
