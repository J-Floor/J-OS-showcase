import { describe, expect, it } from "vitest";

import { fixtureManifest } from "./fixtures/manifest.fixture.ts";
import { allScreen, commandScreen, moduleScreen, rootScreen, signInScreen } from "./help.ts";
import type { CliManifest } from "./manifest.ts";

const manifest: CliManifest = fixtureManifest;
const perks = manifest.modules.find((module) => module.id === "perks");
const decide = manifest.commands.find((entry) => entry.command === "perks.decide");
const list = manifest.commands.find((entry) => entry.command === "perks.list");

function lastLine(lines: readonly string[]): string {
	return lines[lines.length - 1] ?? "";
}

function fail(): never {
	throw new Error("fixture is missing an entry");
}

describe("root screen", () => {
	it("lists every module with its describe and whenToUse on two lines", () => {
		const lines = rootScreen(manifest);
		for (const module of manifest.modules) {
			const index = lines.findIndex((line) => line.includes(module.id) && line.includes(module.describe));
			expect(index).toBeGreaterThanOrEqual(0);
			expect(lines[index + 1]).toContain(module.whenToUse);
		}
	});

	it("lists login and a Global flags block", () => {
		const lines = rootScreen(manifest);
		expect(lines.some((line) => line.includes("login") && line.includes("sign this machine in"))).toBe(true);
		expect(lines).toContain("Global flags:");
		expect(lines.some((line) => line.includes("--limit <n>"))).toBe(true);
	});
});

describe("module screen", () => {
	it("lists a module's commands", () => {
		const lines = moduleScreen(manifest, perks ?? fail());
		expect(lines.some((line) => line.includes("decide") && line.includes(decide?.describe ?? ""))).toBe(true);
	});

	it("says a module with no commands has none yet, and points to the root help", () => {
		const empty = { ...(perks ?? fail()), id: "empty" };
		const lines = moduleScreen(manifest, empty);
		expect(lines).toContain("This module has no commands yet.");
		expect(lastLine(lines)).toBe("next: jfloor --help");
	});
});

describe("command screen", () => {
	it("shows a command's describe, whenToUse, flags and an example", () => {
		const lines = commandScreen(decide ?? fail())._unsafeUnwrap();
		expect(lines[0]).toBe("jfloor perks decide");
		expect(lines).toContain("  --request-id <id>  required");
		expect(lines).toContain("  --note <text>  optional");
		expect(lines).toContain("  --approve | --no-approve  required");
		expect(lines.some((line) => line.startsWith("example: jfloor perks decide --request-id <id>"))).toBe(true);
		expect(lines.join("\n")).toContain("approval (access)");
	});

	it("does not offer the display --limit to a command with its own limit argument", () => {
		const lines = commandScreen(list ?? fail())._unsafeUnwrap();
		expect(lines.join("\n")).toContain("--limit is this command's own argument");
		expect(lines.join("\n")).not.toContain("--limit <n>, --deployment");
	});
});

describe("screens end with next", () => {
	it("ends every screen with a next: line", () => {
		const screens: string[][] = [rootScreen(manifest), allScreen(manifest), signInScreen()];
		for (const module of manifest.modules) screens.push(moduleScreen(manifest, module));
		for (const entry of manifest.commands) screens.push(commandScreen(entry)._unsafeUnwrap());
		for (const lines of screens) expect(lastLine(lines).startsWith("next: ")).toBe(true);
	});
});

describe("help snapshots", () => {
	it("root screen", () => {
		expect(rootScreen(manifest).join("\n")).toMatchInlineSnapshot(`
			"jfloor: J-OS board work from the command line.

			Sign in:
			  login          sign this machine in to J-OS

			Modules:
			  agreements     Check that a signed agreement matches its sealed record.
			      Use when a signed agreement is disputed, audited, or questioned, and the board needs to confirm the copy is genuine.
			  analytics      Attendance, website traffic and page views.
			      Use when the board asks how many people attend, how the website is doing, or how many page views a period had.
			  applications   Applicants: review the queue, decide, score and undeny.
			      Use when an application arrives by email, a call or a form and the board needs to approve, reject or score the applicant. Once the applicant is already a member, use people.
			  approval       Wait for, or inspect, a board member's approval of a held command.
			      Use when a command returned an approval id, or to check whether a board member has approved or denied a held command.
			  events         Community events: list, create, update, delete, check in, attendees and pictures.
			      Use when an event is announced in chat, by email or on a call and needs creating, changing, listing or checking people in.
			  guests         Guests and hosts: list them, set access and hosts, upgrade to member.
			      Use when a guest needs access or a host assigned, or when a guest becomes a member after a board decision. For members' stage changes, use people.
			  inventory      Inventory categories, item types, items and asset tags.
			      Use when equipment is bought, moved, retired or looked up by its asset tag.
			  links          Links the link-safety check has flagged.
			      Use when a member reports a suspicious link or the board asks which shared links were flagged.
			  log            The activity log: who changed what and when, for a person, an entity or a search.
			      Use when the board asks who changed something, when, or what happened to a person, perk, event, item or task.
			  notifications  The caller's own notification inbox and alert preferences: list, unread count, mark read and set preferences.
			      Use when the caller wants to know what changed since they last looked, to mark alerts read, or to change which alerts they get.
			  onboarding     Onboarding helpers, such as the WhatsApp invite for new members.
			      Use when a new member needs an invite to the community WhatsApp group.
			  people         Members and people: list, update, change stage, notes and board steps.
			      Use when a person's details change, their stage moves on, a note is needed, or the board asks who is a member. For a guest becoming a member, use guests.
			  perks          Perks and the requests members make for them.
			      Use when a partner offers or changes a perk by email, WhatsApp or a call, when the board reviews or answers members' perk requests, or when the caller wants a perk for themself. A member's own request is filed by that member in the app, not by the board from the CLI.
			  projects       Projects that group board tasks.
			      Use when a piece of board work spans several tasks and needs a project, with a leader and dates, to group them. For a single piece of work, use tasks.
			  suggestions    Suggestions taken from chat: approve, reject, mark done or turn into an event.
			      Use when a chat thread suggests a change or an event and the board needs to act on the suggestion.
			  tasks          Board tasks: list, create, update and remove.
			      Use when work comes up in a meeting, an email, a WhatsApp thread or a call and someone must own it, or when a task's status or owner changes. For work that spans several tasks, use projects.

			Global flags:
			  --json                 one JSON document, server values as they are
			  --full                 every field of each list item, times absolute
			  --limit <n>            items to show in a list (default 20)
			  --deployment dev|prod  which J-OS deployment to use
			  --all                  every command, on one screen
			  --help                 help for the screen you are on

			next: jfloor <module> --help · jfloor --help --all"
		`);
	});

	it("module screen", () => {
		expect(moduleScreen(manifest, perks ?? fail()).join("\n")).toMatchInlineSnapshot(`
			"jfloor perks: Perks and the requests members make for them.
			Use when a partner offers or changes a perk by email, WhatsApp or a call, when the board reviews or answers members' perk requests, or when the caller wants a perk for themself. A member's own request is filed by that member in the app, not by the board from the CLI.

			Commands:
			  decide  Decide a member's perk request.
			  list    List open perk requests.

			next: jfloor perks <command> --help · jfloor --help"
		`);
	});

	it("command screen", () => {
		expect(commandScreen(decide ?? fail())._unsafeUnwrap().join("\n")).toMatchInlineSnapshot(`
			"jfloor perks decide
			Decide a member's perk request.
			Use when the board approves or rejects a perk request.
			Needs a board member's approval (access).

			Flags:
			  --request-id <id>  required
			  --approve | --no-approve  required
			  --note <text>  optional
			Also: --json, --full, --limit <n>, --deployment dev|prod

			example: jfloor perks decide --request-id <id> --approve
			next: jfloor perks list"
		`);
	});

	it("--all screen", () => {
		expect(allScreen(manifest).join("\n")).toMatchInlineSnapshot(`
			"Every command:
			  jfloor perks decide  Decide a member's perk request.
			  jfloor perks list    List open perk requests.
			  jfloor people list   List members.

			next: jfloor --help"
		`);
	});

	it("no-session screen", () => {
		expect(signInScreen().join("\n")).toMatchInlineSnapshot(`
			"Sign in first: jfloor login
			next: jfloor login"
		`);
	});
});

describe("choice flags", () => {
	it("lists the allowed words in the flag's placeholder", () => {
		const entry = {
			...(list ?? fail()),
			args: {
				type: "object",
				value: {
					module: {
						fieldType: {
							type: "union",
							value: [
								{ type: "literal", value: "people" },
								{ type: "literal", value: "perks" },
							],
						},
						optional: true,
					},
				},
			},
		};
		expect(commandScreen(entry)._unsafeUnwrap()).toContain("  --module <people|perks>  optional");
	});
});
