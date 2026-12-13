import { readFileSync } from "node:fs";

import { err, ok, Result } from "neverthrow";

import { CliError } from "./cliError.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import {
	CONVEX_CLOUD_SUFFIX,
	CONVEX_SITE_SUFFIX,
	defaultPublishedDeps,
	loadPublishedEndpoints,
	type PublishedEndpointDeps,
} from "./publishedEndpoints.ts";

export type Deployment = "dev" | "prod";

export type Endpoints = { convexUrl: string; siteUrl: string };

const DEFAULT_DEPLOYMENT: Deployment = "prod";
const DEPLOYMENT_ENV_VAR = "JFLOOR_DEPLOYMENT";
const DEV_ENV_FILE = new URL("../../web/.env.local", import.meta.url);
const MISSING_DEV_ENV_MESSAGE =
	"No apps/web/.env.local. Run bunx convex dev once in apps/web, then retry.";
const MISSING_DEV_URL_MESSAGE =
	"VITE_CONVEX_URL is missing from apps/web/.env.local. Run bunx convex dev once in apps/web, then retry.";

function parseDeployment(raw: string): Result<Deployment, CliError> {
	if (raw === "dev" || raw === "prod") return ok(raw);
	return err(
		new CliError(
			`Unknown deployment "${raw}". Use dev or prod.`,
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
	return Result.fromThrowable(() =>
		readFileSync(DEV_ENV_FILE, "utf8")
	)().unwrapOr(null);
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
	published: PublishedEndpointDeps;
};

function defaultEndpointDeps(): EndpointDeps {
	return {
		readEnvironmentFile: readDevelopmentEnvironmentFile,
		published: defaultPublishedDeps(),
	};
}

/** Prod comes from the app origin; dev from apps/web/.env.local in this checkout. */
export async function endpoints(
	target: Deployment,
	deps: EndpointDeps = defaultEndpointDeps()
): Promise<Result<Endpoints, CliError>> {
	if (target === "prod") return loadPublishedEndpoints(deps.published);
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
