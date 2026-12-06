import { type JSX, createContext, useContext } from "solid-js";

import { api } from "../../../convex/_generated/api";

import { useQuery } from "./useQuery.ts";

function boardLevelQuery() {
	return useQuery(api.people.listBoardLevel, {});
}

function hostsQuery() {
	return useQuery(api.people.listHosts, {});
}

type WarmLists = {
	boardLevel: ReturnType<typeof boardLevelQuery>;
	hosts: ReturnType<typeof hostsQuery>;
};

const BoardLevelContext = createContext<WarmLists>();

/**
 * Subscribes to the board + admin list and the guest hosts once, high in the
 * shell, so a page or dialog that mounts on navigation reads them warm instead
 * of re-subscribing and flashing "Loading…". The host list is warm too: a
 * dialog that focuses its host picker on open finds the picker on first paint.
 */
export function BoardLevelProvider(props: {
	children: JSX.Element;
}): JSX.Element {
	const lists: WarmLists = {
		boardLevel: boardLevelQuery(),
		hosts: hostsQuery(),
	};
	return (
		<BoardLevelContext.Provider value={lists}>
			{props.children}
		</BoardLevelContext.Provider>
	);
}

/** Board + admin with active access: task assignees and project leaders.
 *  Reads the warm provider when mounted under it, and subscribes directly
 *  otherwise. */
export function useBoardLevel() {
	const context = useContext(BoardLevelContext);
	return context?.boardLevel ?? boardLevelQuery();
}

/** Who may host a guest (`people.listHosts`). Reads the warm provider when
 *  mounted under it, and subscribes directly otherwise. */
export function useHosts() {
	const context = useContext(BoardLevelContext);
	return context?.hosts ?? hostsQuery();
}
