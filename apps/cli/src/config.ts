import { err, ok, Result } from "neverthrow";

import { CliError } from "./cliError.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import {
	CONVEX_CLOUD_SUFFIX,
	CONVEX_SITE_SUFFIX,
	type HostedDeployment,
	loadHostedEndpoints,
	readHostedEndpointsFile,
} from "./hostedEndpoints.ts";
import { readTextFile } from "./textFile.ts";

/** Every deployment `--deployment` accepts. */
const DEPLOYMENTS = ["dev", "prod", "staging"] as const;
export type Deployment = (typeof DEPLOYMENTS)[number];
/** The `--deployment` choices as help prints them: dev|prod|staging. */
export const DEPLOYMENT_CHOICES = DEPLOYMENTS.join("|");

export type Endpoints = { convexUrl: string; siteUrl: string };

/** The deployment a call uses when neither the flag nor the env var names one. */
export const DEFAULT_DEPLOYMENT: Deployment = "prod";
const DEPLOYMENT_ENV_VAR = "JFLOOR_DEPLOYMENT";
/** The `--deployment` flag word, and the `--deployment=<name>` form that names a deployment in one word. */
export const DEPLOYMENT_FLAG = "--deployment";
export const DEPLOYMENT_FLAG_PREFIX = `${DEPLOYMENT_FLAG}=`;
const DEV_ENV_FILE = new URL("../../web/.env.local", import.meta.url);
const MISSING_DEV_ENV_MESSAGE =
	"No apps/web/.env.local. Run bunx convex dev once in apps/web, then retry.";
const MISSING_DEV_URL_MESSAGE =
	"VITE_CONVEX_URL is missing from apps/web/.env.local. Run bunx convex dev once in apps/web, then retry.";

function parseDeployment(raw: string): Result<Deployment, CliError> {
	const known = DEPLOYMENTS.find((name) => name === raw);
	if (known !== undefined) return ok(known);
	return err(
		new CliError(
			`Unknown deployment "${raw}". Use ${DEPLOYMENTS.join(", ")}.`,
			EXIT_FAILED
		)
	);
}

export function deployment(
	flag?: string,
	environment: Record<string, string | undefined> = process.env
): Result<Deployment, CliError> {
	const raw = flag ?? environment[DEPLOYMENT_ENV_VAR];
	if (raw === undefined || raw === "") return ok(DEFAULT_DEPLOYMENT);
	return parseDeployment(raw);
}

function readDevelopmentEnvironmentFile(): string | null {
	return readTextFile(DEV_ENV_FILE);
}

export function readEnvironmentValue(
	text: string,
	key: string
): string | undefined {
	for (const line of text.split("\n")) {
		const match = /^([A-Z_]+)\s*=(.*)$/.exec(line.trim());
		if (match?.[1] === key)
			return match[2]?.trim().replace(/^(["'])(.*)\1$/, "$2");
	}
	return undefined;
}

type EndpointDeps = {
	readEnvironmentFile: () => string | null;
	readHostedEndpointsFile: (deployment: HostedDeployment) => string | null;
};

function defaultEndpointDeps(): EndpointDeps {
	return {
		readEnvironmentFile: readDevelopmentEnvironmentFile,
		readHostedEndpointsFile,
	};
}

/** Every deployment comes from a file in this J-OS checkout: prod and staging from the skill's endpoints files, dev from apps/web/.env.local. */
export function endpoints(
	target: Deployment,
	deps: EndpointDeps = defaultEndpointDeps()
): Result<Endpoints, CliError> {
	if (target !== "dev")
		return loadHostedEndpoints(() =>
			deps.readHostedEndpointsFile(target)
		);
	const text = deps.readEnvironmentFile();
	if (text === null)
		return err(new CliError(MISSING_DEV_ENV_MESSAGE, EXIT_FAILED));
	const convexUrl = readEnvironmentValue(text, "VITE_CONVEX_URL");
	if (convexUrl === undefined || !convexUrl.endsWith(CONVEX_CLOUD_SUFFIX)) {
		return err(new CliError(MISSING_DEV_URL_MESSAGE, EXIT_FAILED));
	}
	const base = convexUrl.slice(0, -CONVEX_CLOUD_SUFFIX.length);
	return ok({ convexUrl, siteUrl: `${base}${CONVEX_SITE_SUFFIX}` });
}
