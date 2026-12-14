import { describe, expect, it } from "vitest";

import { fixtureManifest } from "./fixtures/manifest.fixture.ts";
import { allScreen, carriedFlagsOf, CLIENT_VERBS, clientVerbOf, clientVerbScreen, commandScreen, moduleScreen, nextLine, rootScreen, withCarried } from "./help.ts";
import type { CliManifest } from "./manifest.ts";

const PROD = { deployment: "prod", bare: "prod" } as const;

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

describe("approval module screen", () => {
	it("lists the approval verbs, not an empty module", () => {
		const approval = manifest.modules.find((module) => module.id === "approval");
		expect(approval).toBeDefined();
		const lines = moduleScreen(manifest, approval!, PROD).join("\n");
		expect(lines).toContain("wait");
		expect(lines).toContain("show");
		expect(lines).not.toContain("no commands yet");
	});
});

describe("root screen", () => {
	it("lists approval once, under Approvals, and not again as a module", () => {
		const lines = rootScreen(manifest, PROD);
		const approvalLines = lines.filter((line) => /^\s+approval(\s|$)/.test(line));
		expect(approvalLines).toHaveLength(2);
		expect(approvalLines.every((line) => line.includes("approval wait") || line.includes("approval show"))).toBe(true);
	});

	it("lists every module with its describe and whenToUse on two lines", () => {
		const lines = rootScreen(manifest, PROD);
		for (const module of manifest.modules.filter((item) => item.id !== "approval")) {
			const index = lines.findIndex((line) => line.includes(module.id) && line.includes(module.describe));
			expect(index).toBeGreaterThanOrEqual(0);
			expect(lines[index + 1]).toContain(module.whenToUse);
		}
	});

	it("lists login and a Global flags block", () => {
		const lines = rootScreen(manifest, PROD);
		expect(lines.some((line) => line.includes("login") && line.includes("sign this machine in"))).toBe(true);
		expect(lines).toContain("Global flags:");
		expect(lines.some((line) => line.includes("--limit <n>"))).toBe(true);
	});
});

describe("module screen", () => {
	it("lists a module's commands", () => {
		const lines = moduleScreen(manifest, perks ?? fail(), PROD);
		expect(lines.some((line) => line.includes("decide") && line.includes(decide?.describe ?? ""))).toBe(true);
	});

	it("says a module with no commands has none yet, and points to the root help", () => {
		const empty = { ...(perks ?? fail()), id: "empty" };
		const lines = moduleScreen(manifest, empty, PROD);
		expect(lines).toContain("This module has no commands yet.");
		expect(lastLine(lines)).toBe("next: jfloor --help");
	});
});

describe("command screen", () => {
	it("shows a command's describe, whenToUse, flags and an example", () => {
		const lines = commandScreen(decide ?? fail(), PROD, manifest)._unsafeUnwrap();
		expect(lines[0]).toBe("jfloor perks decide");
		expect(lines).toContain("  --request <id>  required  e.g. k57example000000000000000000000");
		expect(lines).toContain("  --note <text>  optional  e.g. \"some text\"");
		expect(lines).toContain("  --approve | --no-approve  required");
		expect(lines.some((line) => line.startsWith("example: jfloor perks decide --request k57example000000000000000000000"))).toBe(true);
		expect(lines).toContain("Tags: (access) Changes who can get in.");
	});

	it("does not offer the display --limit to a command with its own limit argument", () => {
		const lines = commandScreen(list ?? fail(), PROD, manifest)._unsafeUnwrap();
		expect(lines.join("\n")).toContain("--limit is this command's own argument");
		expect(lines.join("\n")).not.toContain("--limit <n>, --deployment");
	});
});

describe("screens end with next", () => {
	it("ends every screen with a next: line", () => {
		const screens: string[][] = [rootScreen(manifest, PROD), allScreen(manifest, PROD)];
		for (const module of manifest.modules) screens.push(moduleScreen(manifest, module, PROD));
		for (const entry of manifest.commands) screens.push(commandScreen(entry, PROD, manifest)._unsafeUnwrap());
		for (const lines of screens) expect(lastLine(lines).startsWith("next: ")).toBe(true);
	});
});

describe("help snapshots", () => {
	it("root screen", () => {
		expect(rootScreen(manifest, PROD).join("\n")).toMatchInlineSnapshot(`
			"jfloor: J-OS board work from the command line.

			Sign in:
			  login   sign this machine in to J-OS
			  logout  end this machine's J-OS sign-in

			Approvals:
			  approval wait  wait for a held command's approval, then run the approved calls
			  approval show  show an approval's state and each call's status; does not wait

			Modules:
			  agreements     Check that a signed agreement matches its sealed record.
			      Use when a signed agreement is disputed, audited, or questioned, and the board needs to confirm the copy is genuine.
			  analytics      Attendance, website traffic and page views.
			      Use when the board asks how many people attend, how the website is doing, or how many page views a period had.
			  applications   Applicants: review the queue, decide, score and undeny.
			      Use when an application arrives by email, a call or a form and the board needs to approve, reject or score the applicant. Once the applicant is already a member, use people.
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
			  --json                 one JSON document: server values, times as ISO 8601
			  --full                 every field of each list item, times absolute
			  --limit <n>            items to show in a list (default 20)
			  --deployment dev|prod|staging  which J-OS deployment to use
			  --all                  every command, on one screen
			  --help                 help for the screen you are on

			next: jfloor --help --all"
		`);
	});

	it("module screen", () => {
		expect(moduleScreen(manifest, perks ?? fail(), PROD).join("\n")).toMatchInlineSnapshot(`
			"jfloor perks: Perks and the requests members make for them.
			Use when a partner offers or changes a perk by email, WhatsApp or a call, when the board reviews or answers members' perk requests, or when the caller wants a perk for themself. A member's own request is filed by that member in the app, not by the board from the CLI.

			Commands:
			  decide  Decide a member's perk request.
			  list    List open perk requests.

			next: jfloor perks list · jfloor --help"
		`);
	});

	it("command screen", () => {
		expect(commandScreen(decide ?? fail(), PROD, manifest)._unsafeUnwrap().join("\n")).toMatchInlineSnapshot(`
			"jfloor perks decide
			Decide a member's perk request.
			Use when the board approves or rejects a perk request.
			Needs a board member's approval (access).
			Tags: (access) Changes who can get in.

			Flags:
			  --request <id>  required  e.g. k57example000000000000000000000
			  --approve | --no-approve  required
			  --note <text>  optional  e.g. "some text"
			Also: --json, --full, --limit <n>, --deployment dev|prod|staging

			example: jfloor perks decide --request k57example000000000000000000000 --approve
			next: jfloor perks list"
		`);
	});

	it("--all screen", () => {
		expect(allScreen(manifest, PROD).join("\n")).toMatchInlineSnapshot(`
			"Every command:
			  jfloor login          sign this machine in to J-OS
			  jfloor logout         end this machine's J-OS sign-in
			  jfloor approval wait  wait for a held command's approval, then run the approved calls
			  jfloor approval show  show an approval's state and each call's status; does not wait
			  jfloor perks decide   Decide a member's perk request.
			  jfloor perks list     List open perk requests.
			  jfloor people list    List members.

			next: jfloor --help"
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
		expect(commandScreen(entry, PROD, manifest)._unsafeUnwrap()).toContain("  --module <people|perks>  optional  e.g. people");
	});
});

describe("client verbs", () => {
	it.each(CLIENT_VERBS.map((verb) => [verb.words, verb] as const))("%s: its help opens with the usage and ends with next", (_words, verb) => {
		const screen = clientVerbScreen(verb, PROD);
		expect(screen[0]).toBe(verb.usage);
		expect(screen[screen.length - 1]).toMatch(/^next: /);
	});

	it.each(CLIENT_VERBS.map((verb) => [verb.words] as const))("%s is listed on the root screen and in --all", (words) => {
		const root = rootScreen(fixtureManifest, PROD).join("\n");
		const every = allScreen(fixtureManifest, PROD).join("\n");
		expect(root).toContain(`  ${words}`);
		expect(every).toContain(`jfloor ${words}`);
	});

	it("finds a verb by its words, and no other", () => {
		expect(clientVerbOf(["approval", "wait"])?.words).toBe("approval wait");
		expect(clientVerbOf(["approval"])).toBeUndefined();
		expect(clientVerbOf(["logout"])?.usage).toContain("jfloor logout");
	});
});


describe("next lines carry the call's deployment", () => {
	it("adds the non-default deployment to each bare command", () => {
		expect(withCarried(["jfloor tasks list", "jfloor login"], { deployment: "staging", bare: "prod" })).toEqual([
			"jfloor tasks list --deployment staging",
			"jfloor login --deployment staging",
		]);
		expect(nextLine(["jfloor tasks list"], { deployment: "dev", bare: "prod" })).toBe("next: jfloor tasks list --deployment dev");
	});

	it("adds nothing for the default deployment", () => {
		expect(nextLine(["jfloor tasks list", "jfloor --help"], PROD)).toBe("next: jfloor tasks list · jfloor --help");
	});

	it("does not repeat a deployment the line already names", () => {
		expect(withCarried(["jfloor tasks list --deployment staging"], { deployment: "staging", bare: "prod" })).toEqual([
			"jfloor tasks list --deployment staging",
		]);
	});
});

describe("carried deployment", () => {
	it("carries an explicit prod flag when the environment names staging", () => {
		const carried = carriedFlagsOf("prod", { JFLOOR_DEPLOYMENT: "staging" });
		expect(nextLine(["jfloor tasks list"], carried)).toBe("next: jfloor tasks list --deployment prod");
	});

	it("carries nothing when the explicit flag matches what the environment resolves to", () => {
		const carried = carriedFlagsOf("staging", { JFLOOR_DEPLOYMENT: "staging" });
		expect(nextLine(["jfloor tasks list"], carried)).toBe("next: jfloor tasks list");
	});

	it("does not carry a flag onto a line that names another program", () => {
		expect(withCarried(["git pull"], { deployment: "staging", bare: "prod" })).toEqual(["git pull"]);
	});

	it("carries past a quoted value that only looks like the flag", () => {
		const items = ["jfloor perks decide --request 'see --deployment notes'"];
		expect(withCarried(items, { deployment: "staging", bare: "prod" })).toEqual([
			"jfloor perks decide --request 'see --deployment notes' --deployment staging",
		]);
	});

	it("prints no placeholder in a module's next line", () => {
		const screen = moduleScreen(manifest, manifest.modules[0] ?? fail(), PROD);
		expect(screen.at(-1)).not.toMatch(/[<>]/);
	});
});
