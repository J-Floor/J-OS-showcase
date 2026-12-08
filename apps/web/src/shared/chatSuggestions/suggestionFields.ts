/** Whether `text` is word for word in one of the cited messages. Empty text has nothing to check. */
export function quoteIsVerbatim(
	text: string,
	cited: readonly { text: string }[]
): boolean {
	return text === "" || cited.some((message) => message.text.includes(text));
}

/** An event suggestion can become an event once it has a name and both times. */
export function canApproveEvent(fields: {
	name: string;
	startsAtLocal?: string | undefined;
	endsAtLocal?: string | undefined;
}): boolean {
	return (
		fields.name.trim() !== "" &&
		Boolean(fields.startsAtLocal) &&
		Boolean(fields.endsAtLocal)
	);
}
