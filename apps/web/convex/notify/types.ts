import type { GenericValidator, Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

import type { Category, NotificationPrefs } from "./categories.ts";

/** What the service worker shows (`src/sw/push.ts` parses exactly this). */
export type PushMessage = {
	title: string;
	body: string;
	url: string;
	/** Collapses repeats of the same notification on the device. */
	tag: string;
};

export type EmailMessage = { subject: string; html: string; text: string };

export type PushKeys = { endpoint: string; p256dh: string; auth: string };

export type Recipient = {
	personId: Id<"people">;
	email: string;
	firstName: string;
	tier: Doc<"people">["tier"];
	prefs: NotificationPrefs | undefined;
};

export type ResolvedRecipient = Recipient & { subscriptions: PushKeys[] };

/**
 * One notification kind: who gets it and how it reads on each channel.
 * Every kind has `push`: its message is also the row kept in each recipient's
 * notification history (`notify/inbox.ts`). `urgent` (email at once, quota
 * class critical) and `instant` (email at once, class notification) kinds may
 * have `email`; absent = push-only. `email` may return null to skip one
 * recipient's email (e.g. a person who already gets a transactional email
 * for the same event). A `digest` kind has no instant email: the daily
 * digest (`notify/digest.ts`) carries its history rows.
 */
export type KindDefinition<Payload extends GenericValidator> = {
	category: Category;
	payload: Payload;
	/** The perk request this notification is about, if any: once it is
	 *  deleted nobody is notified and no history row is written. */
	requestId?: (payload: Infer<Payload>) => Id<"perkRequests"> | undefined;
	audience: (
		context: QueryCtx,
		payload: Infer<Payload>
	) => Promise<Id<"people">[]>;
	push: (payload: Infer<Payload>, recipient: Recipient) => PushMessage;
} & (
	| {
			delivery: "urgent" | "instant";
			email?: (
				payload: Infer<Payload>,
				recipient: Recipient
			) => EmailMessage | null;
	  }
	| { delivery: "digest"; email?: never }
);

export type AnyKindDefinition = KindDefinition<GenericValidator>;

/** Identity helper so each kind file infers its payload type from its validator. */
export function defineKind<Payload extends GenericValidator>(
	definition: KindDefinition<Payload>
): KindDefinition<Payload> {
	return definition;
}

export type PushSendResult = { delivered: number; failed: number };

/** `delivered` and `failed` count push messages per device plus emails per
 *  person, so one recipient can add several. A skipped channel adds nothing. */
export type DispatchResult = {
	recipients: number;
	delivered: number;
	failed: number;
};
