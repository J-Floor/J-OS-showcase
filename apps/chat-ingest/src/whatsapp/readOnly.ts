type Group = { id: string; subject: string; size?: number };

/** The bot reads the chat and never writes to it: hand the rest of the code only the event stream, the list of groups and a way to stop. */
export function readOnly<
	Socket extends {
		ev: unknown;
		end: (error: Error | undefined) => void;
		groupFetchAllParticipating: () => Promise<Record<string, Group>>;
	},
>(
	socket: Socket
): Pick<Socket, "ev" | "end"> & { groups: () => Promise<Group[]> } {
	return {
		ev: socket.ev,
		end: socket.end.bind(socket),
		groups: async () =>
			Object.values(await socket.groupFetchAllParticipating()),
	};
}

/** One line per group: its id, name and size. */
export function describeGroups(groups: Group[]): string[] {
	return groups.map(
		({ id, subject, size }) => `${id} | ${subject} | ${size ?? "?"} people`
	);
}
