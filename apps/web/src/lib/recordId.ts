/** A record id as Convex writes it: 32 lowercase letters and digits. The server refuses any other
 *  string where it takes an id, so a URL's id is checked here before it is sent. */
const RECORD_ID = /^[a-z0-9]{32}$/;

export function isRecordId(text: string): boolean {
	return RECORD_ID.test(text);
}
