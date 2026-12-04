/** The bot reads the chat and never writes to it: hand the rest of the code only the event stream and a way to stop. */
export function readOnly<
	Socket extends { ev: unknown; end: (error: Error | undefined) => void },
>(socket: Socket): Pick<Socket, "ev" | "end"> {
	return { ev: socket.ev, end: socket.end.bind(socket) };
}
