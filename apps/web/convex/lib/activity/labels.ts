import { RETIRED_DOOR_KEY_STEP_ID } from "../onboardingSteps.ts";

/**
 * Board-facing words for the keys a log row carries: a field edit's field, an
 * email's template, an onboarding step, a door's outcome. The log's titles
 * (`apps/web/src/shared/log/lifecycleCopy.ts`, `doorWording.ts`) and the row's
 * search text (`searchText.ts`) both read these maps, so a word is written once.
 */

export const FIELD_LABEL: Record<string, string> = {
	phone: "Phone",
	firstName: "First name",
	lastName: "Last name",
	hostedBy: "Hosted by",
	hostNote: "Host note",
	ventureName: "Venture",
	"venture.name": "Venture",
	"venture.productStage": "Product stage",
	"venture.fundingStage": "Funding stage",
	"venture.teamSize": "Team size",
	"venture.description": "Venture description",
	"venture.whyJoin": "Why they want to join",
	"venture.pastBuilt": "What they built before",
	"venture.links": "Links",
	"venture.referral": "Referral",
	vertical: "Verticals",
	notes: "Board notes",
	location: "Location",
};

export const EMAIL_LABEL: Record<string, string> = {
	approval: "you're in",
	rejection: "application turned down",
	upgrade: "upgraded to member",
	verify: "verify your email",
	expiry: "guest access ending",
};

export const STEP_LABEL: Record<string, string> = {
	welcome: "the welcome screen",
	document: "the agreement",
	rules: "the house rules",
	[RETIRED_DOOR_KEY_STEP_ID]: "door-key setup",
	visit: "their first visit",
};

/** A non-ok door outcome as a phrase in a sentence: "failed", "dry run". */
export const OUTCOME_PHRASE: Record<
	"partial" | "failed" | "dry-run" | "busy",
	string
> = {
	partial: "partial",
	failed: "failed",
	"dry-run": "dry run",
	busy: "busy",
};
