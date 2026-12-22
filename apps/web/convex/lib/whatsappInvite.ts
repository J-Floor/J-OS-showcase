/** The community WhatsApp group invite link from the environment: the `whatsappInvite` answer and the chat slide's QR. Undefined when none is set. */
export function whatsappInviteUrl(): string | undefined {
	const url = process.env.WHATSAPP_INVITE_URL;
	return url === undefined || url === "" ? undefined : url;
}
