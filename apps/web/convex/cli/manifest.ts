import { isCliIdentity } from "../lib/cliSpec.ts";
import { can } from "../lib/functions.ts";
import { refuse } from "../lib/result.ts";

import { manifest as generated } from "./manifest.generated.ts";
import type { Manifest } from "./manifestBuild.ts";

/** The committed manifest, as the CLI reads it. Only the CLI may call it: the
 *  web app has no use for it, and a web caller is refused. */
export const manifest = can("view")
	.the("App")
	.viaCli({
		command: "_cli.manifest",
		describe: "Return the command manifest the CLI builds its help from.",
		whenToUse:
			"Use when the CLI starts, to learn which modules and commands exist and which need approval.",
	})
	.asQuery({
		args: {},
		handler: async (context): Promise<Manifest> => {
			if (!isCliIdentity(await context.auth.getUserIdentity()))
				refuse({ type: "CliNotExposed" });
			return generated;
		},
	});
