// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Captcha, CaptchaAction } from "./turnstile.ts";

type CaptchaModule = typeof import("./turnstile.ts");
type SolidTesting = typeof import("@solidjs/testing-library");

const SCRIPT_URL =
	"https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const DEADLINE_MS = 30_000;
const SITE_KEY = "test-turnstile-site-key";

// Fresh modules per test: the script promise is module state, and Solid's
// owner (onMount, onCleanup) must come from the same Solid instance as the
// module that calls it.
let captchaModule: CaptchaModule;
let solid: SolidTesting;
let renders: {
	container: HTMLElement;
	options: TurnstileRenderOptions;
	id: string;
}[];
let removed: string[];
let resets: string[];

function widgetAt(index: number) {
	const widget = renders.at(index);
	if (!widget) throw new Error(`no widget ${index} rendered`);
	return widget;
}

/** A fake window.turnstile. The test plays the widget: it calls a callback
 *  with the token it wants. Like the real script, it throws on ready(). */
function installTurnstile(
	answer?: (
		container: HTMLElement,
		options: TurnstileRenderOptions,
		id: string
	) => string | null | undefined
) {
	let count = 0;
	const fake = {
		render: vi.fn(
			(container: HTMLElement, options: TurnstileRenderOptions) => {
				count += 1;
				const id = `widget-${count}`;
				renders.push({ container, options, id });
				return answer ? answer(container, options, id) : id;
			}
		),
		remove: vi.fn((id: string) => {
			removed.push(id);
		}),
		reset: vi.fn((id: string) => {
			resets.push(id);
		}),
		ready: vi.fn(() => {
			throw new Error("ready() throws on a script loaded from code");
		}),
	};
	window.turnstile = fake;
	return fake;
}

function scriptElements() {
	return document.head.querySelectorAll<HTMLScriptElement>(
		`script[src="${SCRIPT_URL}"]`
	);
}

function fireScriptEvent(type: "load" | "error") {
	const last = Array.from(scriptElements()).at(-1);
	if (!last) throw new Error("no Turnstile script in the page");
	last.dispatchEvent(new Event(type));
}

/** Lets the promise chain run up to the point where render() is called. */
async function flush() {
	for (let step = 0; step < 10; step += 1) await Promise.resolve();
}

/** Mounts a component that calls createCaptcha, so onMount and onCleanup run
 *  under a Solid owner. */
function mount(action: CaptchaAction = "signup") {
	const holder = {} as { captcha: Captcha };
	const page = solid.render(() => {
		holder.captcha = captchaModule.createCaptcha(action);
		return null;
	});
	return { page, captcha: holder.captcha };
}

/** Records what a pending promise settles with. */
function track<Value>(promise: PromiseLike<Value>) {
	const outcome = vi.fn();
	void Promise.resolve(promise).then(outcome);
	return outcome;
}

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	vi.stubEnv("VITE_TURNSTILE_SITE_KEY", SITE_KEY);
	vi.resetModules();
	captchaModule = await import("./turnstile.ts");
	solid = await import("@solidjs/testing-library");
	renders = [];
	removed = [];
	resets = [];
});

afterEach(() => {
	solid.cleanup();
	vi.useRealTimers();
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	delete window.turnstile;
	for (const script of scriptElements()) script.remove();
	document.body.replaceChildren();
});

test("loads the script once from the explicit-render URL, and renders only after its load event", async () => {
	const fake = installTurnstile();
	const { captcha } = mount();
	captcha.warmUp();
	captcha.warmUp();
	await flush();

	expect(scriptElements()).toHaveLength(1);
	expect(scriptElements()[0]?.src).toBe(SCRIPT_URL);
	expect(fake.render).not.toHaveBeenCalled();

	fireScriptEvent("load");
	await flush();
	expect(fake.render).toHaveBeenCalledTimes(1);
	expect(fake.ready).not.toHaveBeenCalled();
});

test("focus renders one widget with the page's action and the refresh and retry options", async () => {
	installTurnstile();
	const { captcha } = mount("visitor");
	fireScriptEvent("load");
	captcha.warmUp();
	await flush();
	captcha.warmUp();
	await flush();

	expect(renders).toHaveLength(1);
	expect(widgetAt(0).options.sitekey).toBe(SITE_KEY);
	expect(widgetAt(0).options.action).toBe("visitor");
	expect(widgetAt(0).options["refresh-expired"]).toBe("auto");
	expect(widgetAt(0).options["retry-interval"]).toBe(500);
});

test("a page where nobody focuses the form renders no widget", async () => {
	installTurnstile();
	mount();
	fireScriptEvent("load");
	await flush();

	expect(renders).toHaveLength(0);
});

test("a ready token is taken at once, and the widget resets so the next take waits for a new token", async () => {
	installTurnstile();
	const { captcha } = mount();
	captcha.warmUp();
	fireScriptEvent("load");
	await flush();
	widgetAt(0).options.callback("token-1");

	const first = track(captcha.takeToken());
	await flush();
	expect(first).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-1" })
	);
	expect(resets).toEqual(["widget-1"]);

	const second = track(captcha.takeToken());
	await flush();
	expect(second).not.toHaveBeenCalled();

	widgetAt(0).options.callback("token-2");
	await flush();
	expect(second).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-2" })
	);
	expect(vi.getTimerCount()).toBe(0);
});

test("a take with no focus starts the check itself and settles with the first token", async () => {
	installTurnstile();
	const { captcha } = mount();
	fireScriptEvent("load");
	const outcome = track(captcha.takeToken());
	await flush();
	expect(renders).toHaveLength(1);

	widgetAt(0).options.callback("token-3");
	await flush();
	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-3" })
	);
});

test("expiry renews by itself: the take waits for the renewed token and gets it", async () => {
	installTurnstile();
	const { captcha } = mount();
	captcha.warmUp();
	fireScriptEvent("load");
	await flush();
	widgetAt(0).options.callback("token-1");
	widgetAt(0).options["expired-callback"]();

	const outcome = track(captcha.takeToken());
	await flush();
	expect(outcome).not.toHaveBeenCalled();

	widgetAt(0).options.callback("token-renewed");
	await flush();
	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-renewed" })
	);
});

test("a token older than Cloudflare allows is not used, even when its expiry was missed: the take waits for a new one", async () => {
	installTurnstile();
	const now = vi.spyOn(Date, "now").mockReturnValue(0);
	const { captcha } = mount();
	captcha.warmUp();
	fireScriptEvent("load");
	await flush();
	widgetAt(0).options.callback("token-old");

	now.mockReturnValue(10 * 60 * 1000);
	const outcome = track(captcha.takeToken());
	await flush();
	expect(outcome).not.toHaveBeenCalled();
	expect(resets).toEqual(["widget-1"]);

	widgetAt(0).options.callback("token-new");
	await flush();
	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-new" })
	);
	now.mockRestore();
});

test("expiry with no renewal settles the take Err 30 seconds after the call, and the next take renders a new widget", async () => {
	installTurnstile();
	const { captcha } = mount();
	captcha.warmUp();
	fireScriptEvent("load");
	await flush();
	widgetAt(0).options["expired-callback"]();

	const outcome = track(captcha.takeToken());
	vi.advanceTimersByTime(DEADLINE_MS - 1);
	await flush();
	expect(outcome).not.toHaveBeenCalled();

	vi.advanceTimersByTime(1);
	await flush();
	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ error: "captcha failed" })
	);
	expect(removed).toEqual(["widget-1"]);
	expect(widgetAt(0).container.isConnected).toBe(false);

	const second = track(captcha.takeToken());
	await flush();
	expect(renders).toHaveLength(2);
	widgetAt(0).options.callback("token-from-the-dead-widget");
	await flush();
	expect(second).not.toHaveBeenCalled();
	widgetAt(1).options.callback("token-2");
	await flush();
	expect(second).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-2" })
	);
});

test("a script that loads after a deadline still serves the next take, with one tag", async () => {
	installTurnstile();
	const { captcha } = mount();
	const first = track(captcha.takeToken());
	vi.advanceTimersByTime(DEADLINE_MS);
	await flush();
	expect(first).toHaveBeenCalledWith(
		expect.objectContaining({ error: "captcha failed" })
	);

	const second = track(captcha.takeToken());
	expect(scriptElements()).toHaveLength(1);
	fireScriptEvent("load");
	await flush();
	expect(renders).toHaveLength(1);
	widgetAt(0).options.callback("token-1");
	await flush();
	expect(second).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-1" })
	);
});

test("a non-retryable error-callback warns with the code only, fails at once, and tells Turnstile it is handled", async () => {
	installTurnstile();
	const warn = vi.spyOn(console, "warn").mockImplementation(() => null);
	const { captcha } = mount();
	captcha.warmUp();
	fireScriptEvent("load");
	await flush();
	const outcome = track(captcha.takeToken());

	expect(widgetAt(0).options["error-callback"]("110200")).toBe(true);
	await flush();
	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ error: "captcha failed" })
	);
	expect(warn).toHaveBeenCalledWith(expect.stringContaining("110200"));
	expect(removed).toEqual([]);
});

test("a failed check while the person writes shows nothing; the next take removes that widget and starts a new one", async () => {
	installTurnstile();
	vi.spyOn(console, "warn").mockImplementation(() => null);
	const { captcha } = mount();
	captcha.warmUp();
	fireScriptEvent("load");
	await flush();
	widgetAt(0).options["error-callback"]("110200");

	captcha.warmUp();
	await flush();
	expect(renders).toHaveLength(1);

	const outcome = track(captcha.takeToken());
	await flush();
	expect(removed).toEqual(["widget-1"]);
	expect(renders).toHaveLength(2);
	expect(outcome).not.toHaveBeenCalled();

	widgetAt(1).options.callback("token-after-failure");
	await flush();
	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-after-failure" })
	);
});

test("a timeout-callback fails the check at once", async () => {
	installTurnstile();
	const { captcha } = mount();
	captcha.warmUp();
	fireScriptEvent("load");
	await flush();
	const outcome = track(captcha.takeToken());

	widgetAt(0).options["timeout-callback"]();
	await flush();
	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ error: "captcha failed" })
	);
});

test("a before-interactive-callback fails the check at once and warns that the widget must be Invisible", async () => {
	installTurnstile();
	const warn = vi.spyOn(console, "warn").mockImplementation(() => null);
	const { captcha } = mount();
	captcha.warmUp();
	fireScriptEvent("load");
	await flush();
	const outcome = track(captcha.takeToken());

	widgetAt(0).options["before-interactive-callback"]();
	await flush();
	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ error: "captcha failed" })
	);
	expect(warn).toHaveBeenCalledWith(expect.stringContaining("Invisible"));
});

test.each(["300015", "600010"])(
	"the retryable code %s returns false and keeps the widget until a later token",
	async (code) => {
		installTurnstile();
		const { captcha } = mount();
		captcha.warmUp();
		fireScriptEvent("load");
		await flush();
		const outcome = track(captcha.takeToken());

		expect(widgetAt(0).options["error-callback"](code)).toBe(false);
		await flush();
		expect(outcome).not.toHaveBeenCalled();
		expect(removed).toEqual([]);

		widgetAt(0).options.callback("token-retried");
		await flush();
		expect(outcome).toHaveBeenCalledWith(
			expect.objectContaining({ value: "token-retried" })
		);
	}
);

test("a frame that did not load (200500) fails the check at once, and the next take renders a new widget", async () => {
	installTurnstile();
	vi.spyOn(console, "warn").mockImplementation(() => null);
	const { captcha } = mount();
	captcha.warmUp();
	fireScriptEvent("load");
	await flush();
	expect(widgetAt(0).options["error-callback"]("200500")).toBe(true);

	const outcome = track(captcha.takeToken());
	await flush();
	expect(renders).toHaveLength(2);
	widgetAt(1).options.callback("token-2");
	await flush();
	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-2" })
	);
});

test("a widget that solves after it reported a failure still gives its token", async () => {
	installTurnstile();
	vi.spyOn(console, "warn").mockImplementation(() => null);
	const { captcha } = mount();
	captcha.warmUp();
	fireScriptEvent("load");
	await flush();
	widgetAt(0).options["error-callback"]("110200");
	widgetAt(0).options.callback("token-late");

	const outcome = track(captcha.takeToken());
	await flush();
	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-late" })
	);
	expect(renders).toHaveLength(1);
});

test("a newer token replaces the one that nobody took", async () => {
	installTurnstile();
	const { captcha } = mount();
	captcha.warmUp();
	fireScriptEvent("load");
	await flush();
	widgetAt(0).options.callback("token-1");
	widgetAt(0).options.callback("token-2");

	const outcome = track(captcha.takeToken());
	await flush();
	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-2" })
	);
});

test("a callback that fires during render() serves the take and resets the widget that render returned", async () => {
	installTurnstile((_container, options) => {
		options.callback("token-during-render");
		return "widget-returned";
	});
	const { captcha } = mount();
	const outcome = track(captcha.takeToken());
	fireScriptEvent("load");
	await flush();

	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-during-render" })
	);
	expect(resets).toEqual(["widget-returned"]);
});

test.each([
	{
		name: "render throws",
		answer: () => {
			throw new Error("boom");
		},
	},
	{ name: "render gives no widget id", answer: () => null },
])(
	"$name fails the take at once and leaves no container behind",
	async ({ answer }) => {
		installTurnstile(answer);
		const { captcha } = mount();
		const before = document.body.children.length;
		captcha.warmUp();
		const outcome = track(captcha.takeToken());
		fireScriptEvent("load");
		await flush();

		expect(outcome).toHaveBeenCalledWith(
			expect.objectContaining({ error: "captcha failed" })
		);
		expect(document.body.children).toHaveLength(before);
		expect(removed).toEqual([]);
	}
);

test("a script that fails to load fails the take at once, drops the tag, and the next take loads it again", async () => {
	installTurnstile();
	const { captcha } = mount();
	const failed = track(captcha.takeToken());
	fireScriptEvent("error");
	await flush();
	expect(failed).toHaveBeenCalledWith(
		expect.objectContaining({ error: "captcha failed" })
	);
	expect(scriptElements()).toHaveLength(0);

	const retry = track(captcha.takeToken());
	await flush();
	expect(scriptElements()).toHaveLength(1);
	fireScriptEvent("load");
	await flush();
	widgetAt(0).options.callback("token-2");
	await flush();
	expect(retry).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-2" })
	);
});

test("a load without window.turnstile fails the take, drops the tag, and a retry works", async () => {
	const { captcha } = mount();
	const failed = track(captcha.takeToken());
	fireScriptEvent("load");
	await flush();
	expect(failed).toHaveBeenCalledWith(
		expect.objectContaining({ error: "captcha failed" })
	);
	expect(scriptElements()).toHaveLength(0);

	installTurnstile();
	const retry = track(captcha.takeToken());
	await flush();
	fireScriptEvent("load");
	await flush();
	widgetAt(0).options.callback("token-4");
	await flush();
	expect(retry).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-4" })
	);
});

test("a missing site key fails the take without loading the script, and mount warns with the page's name", async () => {
	vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "");
	const fake = installTurnstile();
	const warn = vi.spyOn(console, "warn").mockImplementation(() => null);
	const { captcha } = mount("signup");

	expect(warn).toHaveBeenCalledWith(
		expect.stringContaining("signup captcha will fail")
	);
	const outcome = track(captcha.takeToken());
	await flush();
	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ error: "captcha failed" })
	);
	expect(scriptElements()).toHaveLength(0);
	expect(fake.render).not.toHaveBeenCalled();
});

test("unmount removes the widget and its container, and a take after it fails", async () => {
	installTurnstile();
	const { captcha, page } = mount();
	const before = document.body.children.length;
	captcha.warmUp();
	fireScriptEvent("load");
	await flush();
	const container = widgetAt(0).container;
	expect(container.isConnected).toBe(true);

	page.unmount();

	expect(removed).toEqual(["widget-1"]);
	expect(container.isConnected).toBe(false);
	expect(document.body.children).toHaveLength(before);
	const outcome = track(captcha.takeToken());
	await flush();
	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ error: "captcha failed" })
	);
});

test("unmount during the script load renders nothing later, and a pending take fails", async () => {
	const fake = installTurnstile();
	const { captcha, page } = mount();
	const outcome = track(captcha.takeToken());
	await flush();

	page.unmount();
	fireScriptEvent("load");
	await flush();

	expect(fake.render).not.toHaveBeenCalled();
	expect(outcome).toHaveBeenCalledWith(
		expect.objectContaining({ error: "captcha failed" })
	);
});

test("a remove() that throws is logged without the token, and the container is still removed", async () => {
	const warn = vi.spyOn(console, "warn").mockImplementation(() => null);
	const fake = installTurnstile();
	fake.remove.mockImplementation(() => {
		throw new Error("widget already gone");
	});
	const { captcha, page } = mount();
	captcha.warmUp();
	fireScriptEvent("load");
	await flush();
	const container = widgetAt(0).container;

	page.unmount();

	expect(warn).toHaveBeenCalledWith("Turnstile could not remove its widget");
	expect(container.isConnected).toBe(false);
});

test("a reset() that throws fails the check, so the next take starts a new widget", async () => {
	const warn = vi.spyOn(console, "warn").mockImplementation(() => null);
	const fake = installTurnstile();
	fake.reset.mockImplementation(() => {
		throw new Error("no widget");
	});
	const { captcha } = mount();
	captcha.warmUp();
	fireScriptEvent("load");
	await flush();
	widgetAt(0).options.callback("token-5");
	const served = track(captcha.takeToken());
	await flush();
	expect(served).toHaveBeenCalledWith(
		expect.objectContaining({ value: "token-5" })
	);
	expect(warn).toHaveBeenCalledWith("Turnstile could not reset its widget");

	const next = track(captcha.takeToken());
	await flush();
	expect(removed).toEqual(["widget-1"]);
	expect(renders).toHaveLength(2);
	expect(next).not.toHaveBeenCalled();
});
