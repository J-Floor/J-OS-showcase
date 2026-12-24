export {};

declare global {
	type TurnstileRenderOptions = {
		sitekey: string;
		action: string;
		callback: (token: string) => void;
		"error-callback": (code: string) => boolean;
		"before-interactive-callback": () => void;
		"expired-callback": () => void;
		"timeout-callback": () => void;
		"refresh-expired": "auto" | "manual" | "never";
		"retry-interval": number;
	};

	type Turnstile = {
		render(
			container: HTMLElement,
			options: TurnstileRenderOptions
		): string | null | undefined;
		remove(widgetId: string): void;
		reset(widgetId: string): void;
	};

	// oxlint-disable-next-line typescript/consistent-type-definitions -- global augmentation requires interface
	interface Window {
		turnstile?: Turnstile;
	}
}
