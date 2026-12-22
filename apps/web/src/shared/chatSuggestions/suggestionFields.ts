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
