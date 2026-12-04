import { Link, Heading, Text } from "jsx-email";

import { EmailLayout } from "../EmailLayout.tsx";
import { styles } from "../theme.ts";

export type Props = {
	/** What happened, in one line — e.g. "Chat bot offline". */
	headline: string;
	/** What to check or do. */
	detail: string;
	chatUrl: string;
	manageUrl: string;
	logoUrl: string;
};

/**
 * The chat bot stopped reporting or was logged out, or came back. New chat
 * suggestions stop arriving while it is down, so the board hears the same
 * day.
 */
export function Template({
	headline,
	detail,
	chatUrl,
	manageUrl,
	logoUrl,
}: Props) {
	return (
		<EmailLayout preview={headline} logoUrl={logoUrl} manageUrl={manageUrl}>
			<Heading style={styles.heading}>{headline}</Heading>
			<Text style={styles.text}>{detail}</Text>
			<Link href={chatUrl} style={styles.button}>
				Open the chat suggestions
			</Link>
		</EmailLayout>
	);
}
