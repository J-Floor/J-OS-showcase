export type NotifyError =
	| { type: "InvalidPushEndpoint" }
	| { type: "NotificationNotFound" }
	| { type: "EmailRejected" }
	| { type: "AlertNotSent" };

export const notifyMessages: Record<NotifyError["type"], string> = {
	InvalidPushEndpoint: "That push endpoint is not valid.",
	NotificationNotFound: "That notification no longer exists.",
	EmailRejected: "The email could not be delivered.",
	AlertNotSent: "The alert could not be sent.",
};
