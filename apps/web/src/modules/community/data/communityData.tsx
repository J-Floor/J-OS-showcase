import { api } from "../../../../convex/_generated/api";
import { useQuery } from "../../../shared/data/useQuery.ts";

// The three board rosters. Each reader subscribes while it is mounted; the
// Convex client shares one subscription between readers of the same query,
// and the query keeper keeps it for a while after the last one leaves, so a
// quick trip to another page does not reload them.
export function useApplications() {
	return useQuery(api.applications.list, {});
}
export function useMembers() {
	return useQuery(api.people.listMembers, {});
}
export function useGuests() {
	return useQuery(api.people.listGuests, {});
}

/** Who may host a guest, as the backend decides (`people.listHosts`), read
 *  from the shell's warm list. */
export { useHosts } from "../../../shared/data/boardLevel.tsx";

/** The chat bot's suggestions, newest first. Subscribed only once `enabled`
 *  says someone reads them. */
export function useChatSuggestions(isEnabled: () => boolean) {
	return useQuery(api.chatSuggestions.list, {}, () => ({
		enabled: isEnabled(),
	}));
}
