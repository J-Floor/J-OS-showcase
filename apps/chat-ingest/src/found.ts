import type { ChatSuggestion } from "./contract.ts";
import type { KnownEvent } from "./pipeline/events.ts";

/** Where an event's picture is: its cover's URL, and the hosts a picture may come from. */
type Cover = { url: string; hosts: readonly string[] };

/** A suggestion as a part found it: the event's `known` entry (for later matches) and its cover, when it has one. */
export type Found = {
	suggestion: ChatSuggestion;
	known?: KnownEvent;
	cover?: Cover;
};
