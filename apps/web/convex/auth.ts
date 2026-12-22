import {
	type AuthFunctions,
	createClient,
	type GenericCtx,
} from "@convex-dev/better-auth";
import { convex, crossDomain } from "@convex-dev/better-auth/plugins";
import { invariant } from "@j-os/result";
import { betterAuth } from "better-auth";
import { magicLink } from "better-auth/plugins";
import { omit } from "convex-helpers";

import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import authConfig from "./auth.config.ts";
import { magicLink as magicLinkEmail } from "./emails/generated/magicLink.ts";
import { noAccount } from "./emails/generated/noAccount.ts";
import { emailUrls } from "./emails/urls.ts";
import { authUserById } from "./lib/authRecords.ts";
import { cliSessionGuard } from "./lib/cliSessionGuard.ts";
import {
	CLI_CLIENT,
	CLI_USER_AGENT_PREFIX,
	WEB_CLIENT,
} from "./lib/cliSpec.ts";
import { sendEmail } from "./lib/email.ts";
import { publicEndpoint } from "./lib/functions.ts";
import { linkLogin } from "./lib/linkLogin.ts";
import { magicLinkDecision } from "./lib/rateLimit.ts";

const siteUrl = process.env.SITE_URL!;

const THIRTY_DAYS = 2_592_000;

const authFunctions: AuthFunctions = internal.auth;

/**
 * Each new session links its user to their person (`linkLogin`), so a person
 * is found by the login they signed in with.
 */
export const authComponent = createClient<DataModel>(components.betterAuth, {
	authFunctions,
	triggers: {
		session: {
			onCreate: async (context, session) => {
				const user = await authUserById(context, session.userId);
				if (user) await linkLogin(context, user);
			},
		},
	},
});

// oxlint-disable-next-line gated-endpoints -- the Better Auth component calls this trigger hook itself; no client reaches it
export const { onCreate } = authComponent.triggersApi();

/**
 * Origins the auth routes accept, for CORS and for callback URLs: the
 * deployment's own site. A bare origin, because Better Auth compares a
 * callback URL's origin to each entry as a string.
 */
export function trustedSiteOrigins(): string[] {
	const site = process.env.SITE_URL;
	return site ? [new URL(site).origin] : [];
}

/**
 * The JWT payload Convex receives: the user's fields, and `client` always, so
 * the CLI mark is read from the session's user agent with no database read.
 * The convex plugin adds `sessionId` for every session (`session.id`), so a
 * write made under a CLI session can name it (`cliSessionOf`).
 */
export function convexJwtPayload({
	user,
	session,
}: {
	user: { id: string; image?: unknown };
	session: { userAgent?: string | null | undefined };
}) {
	return {
		...omit(user, ["id", "image"]),
		client: session.userAgent?.startsWith(CLI_USER_AGENT_PREFIX)
			? CLI_CLIENT
			: WEB_CLIENT,
	};
}

export function createAuth(context: GenericCtx<DataModel>) {
	const baseURL = process.env.CONVEX_SITE_URL;
	return betterAuth({
		...(baseURL !== undefined && { baseURL }),
		trustedOrigins: trustedSiteOrigins(),
		database: authComponent.adapter(context),
		session: { expiresIn: THIRTY_DAYS },
		plugins: [
			crossDomain({ siteUrl }),
			convex({
				authConfig,
				jwt: { definePayload: convexJwtPayload },
			}),
			magicLink({
				storeToken: "hashed",
				sendMagicLink: async ({ email, url }) => {
					invariant(
						"runMutation" in context,
						"sendMagicLink needs an action context"
					);
					// Every branch answers the same (Better Auth reports success),
					// so the endpoint stays non-enumerable: only the mailbox
					// owner can tell a link from "no account".
					const decision = await magicLinkDecision(context, email);
					if (decision === "limited") return;
					const { logoUrl, signinUrl, signUpUrl, privacyUrl } =
						emailUrls();
					if (decision === "noAccount") {
						const { html, text } = noAccount({
							signinUrl,
							signUpUrl,
							logoUrl,
							privacyUrl,
						});
						await sendEmail(context, {
							to: email,
							subject: "No J floor account for this email",
							html,
							text,
							priority: "anonymous",
							devLog: `[no-account] ${email}`,
						});
						return;
					}
					const { html, text } = magicLinkEmail({ url, logoUrl });
					await sendEmail(context, {
						to: email,
						subject: "Your J floor sign-in link",
						html,
						text,
						priority: "critical",
						devLog: `[magic-link] ${email}: ${url}`,
					});
				},
			}),
			cliSessionGuard(),
		],
	});
}

export const getCurrentUser = publicEndpoint.asQuery({
	args: {},
	handler: async (context) => authComponent.getAuthUser(context),
});
