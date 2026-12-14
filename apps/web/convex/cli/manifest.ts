import { publicEndpoint } from "../lib/functions.ts";

import { manifest as generated } from "./manifest.generated.ts";
import type { Manifest } from "./manifestTypes.ts";

/** The committed manifest, as the CLI reads it. Public by design: it holds the command
 *  descriptions and validators, which the public code already shows, so a signed-out CLI
 *  can print its help. Every command it lists still needs a session to run. */
export const manifest = publicEndpoint
	.viaCli({
		command: "_cli.manifest",
		entity: "command list",
		done: "shown",
		action: "read",
		target: "none",
		describe: "Return the command manifest the CLI builds its help from.",
		whenToUse:
			"Use when the CLI starts, to learn which modules and commands exist and which need approval.",
	})
	.asQuery({
		args: {},
		handler: (): Manifest => generated,
	});
