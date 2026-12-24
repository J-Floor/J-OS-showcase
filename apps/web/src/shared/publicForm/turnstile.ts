import { err, errAsync, ok, Result, ResultAsync } from "neverthrow";
import { onCleanup, onMount } from "solid-js";

import {
	captchaTransition,
	initialCaptcha,
	type CaptchaEvent,
	type CaptchaState,
} from "./captchaMachine.ts";
import styles from "./turnstile.module.scss";

export type CaptchaAction = "signup" | "visitor";

export type Captcha = {
	/** Renders the widget if there is none. Calling it often is harmless. */
	warmUp: () => void;
	/** A ready token at once, or the next one within 30 seconds. */
	takeToken: () => ResultAsync<string, string>;
};

// `render=explicit` keeps the script from rendering a widget on its own.
const SCRIPT_URL =
	"https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const DEADLINE_MS = 30_000;
// Turnstile waits 2 seconds plus this before it tries again.
const RETRY_INTERVAL_MS = 500;
// Cloudflare refuses a token after 5 minutes. A frozen page (a phone in another
// app) may miss the expiry, so an old token is not used either.
const TOKEN_MAX_AGE_MS = 280_000;
const CAPTCHA_FAILED = "captcha failed";
// Turnstile retries these error codes by itself. It does not retry 200500 (its
// frame did not load), although its docs call that one retryable too.
const RETRYABLE_PREFIXES = ["300", "600"];

/** One rendered widget and the container it lives in. `id` is known once
 *  render() has returned. */
type Widget = { container: HTMLElement; id?: string };

function siteKey(): string | undefined {
	const key = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;
	return key === undefined || key === "" ? undefined : key;
}

function warn(message: string) {
	// oxlint-disable-next-line eslint/no-console -- the page needs these hints in its console
	console.warn(message);
}

/** Shared by every check. Dropped when the load fails or loads without the
 *  Turnstile API, so the next check tries again. */
let scriptLoaded: Promise<boolean> | undefined;

function loadScript(): Promise<boolean> {
	scriptLoaded ??= new Promise<boolean>((resolve) => {
		const script = document.createElement("script");
		script.src = SCRIPT_URL;
		script.addEventListener("load", () => {
			if (window.turnstile) {
				resolve(true);
				return;
			}
			script.remove();
			scriptLoaded = undefined;
			resolve(false);
		});
		script.addEventListener("error", () => {
			script.remove();
			scriptLoaded = undefined;
			resolve(false);
		});
		document.head.append(script);
	});
	return scriptLoaded;
}

function isRetryable(code: string): boolean {
	return RETRYABLE_PREFIXES.some((prefix) => code.startsWith(prefix));
}

/** The takes that wait for a token, in order. Each is answered once: with a
 *  token, or with null when the check fails or its own deadline passes. */
function createWaitingTakes(onDeadline: () => void) {
	const answers: ((token: string | null) => void)[] = [];

	function add(resolve: (token: string | null) => void) {
		function answer(token: string | null) {
			clearTimeout(timer);
			resolve(token);
		}
		const timer = setTimeout(() => {
			answers.splice(answers.indexOf(answer), 1);
			resolve(null);
			onDeadline();
		}, DEADLINE_MS);
		answers.push(answer);
	}

	return {
		add,
		isEmpty: () => answers.length === 0,
		answerFirst: (token: string) => answers.shift()?.(token),
		failAll: () => {
			for (const answer of answers.splice(0)) answer(null);
		},
	};
}

function removeWidget(widgetId: string | undefined) {
	if (!widgetId) return;
	const removeOrError = Result.fromThrowable(
		() => window.turnstile?.remove(widgetId),
		() => CAPTCHA_FAILED
	);
	const removed = removeOrError();
	if (removed.isErr()) warn("Turnstile could not remove its widget");
}

/** Resets the widget, so its next token is a new check. False when the reset
 *  throws. */
function resetWidget(widgetId: string): boolean {
	const resetOrError = Result.fromThrowable(
		() => window.turnstile?.reset(widgetId),
		() => CAPTCHA_FAILED
	);
	return resetOrError().isOk();
}

function renderInto(
	container: HTMLElement,
	options: TurnstileRenderOptions
): Result<string | null | undefined, string> {
	const renderOrError = Result.fromThrowable(
		() => window.turnstile?.render(container, options),
		() => CAPTCHA_FAILED
	);
	return renderOrError();
}

/** The options of one widget. Its callbacks send events only while the widget
 *  is current: a dropped widget can still call back. No ready(): on a script
 *  loaded from code, ready() throws, so the load event is awaited instead. No
 *  size either: a widget's look is a setting of its site key. */
function renderOptions(options: {
	sitekey: string;
	action: CaptchaAction;
	isCurrent: () => boolean;
	send: (event: CaptchaEvent) => void;
}): TurnstileRenderOptions {
	const { sitekey, action, isCurrent, send } = options;
	return {
		sitekey,
		action,
		callback: (token) => {
			if (isCurrent()) send({ type: "solved", token, at: Date.now() });
		},
		"error-callback": (code) => {
			if (!isCurrent()) return true;
			if (isRetryable(code)) return false;
			warn(`Turnstile failed with code ${code}`);
			send({ type: "failed" });
			return true;
		},
		"before-interactive-callback": () => {
			if (!isCurrent()) return;
			warn(
				"Turnstile needs a click: the widget must be in Invisible mode"
			);
			send({ type: "failed" });
		},
		"expired-callback": () => {
			if (isCurrent()) send({ type: "expired" });
		},
		"timeout-callback": () => {
			if (isCurrent()) send({ type: "failed" });
		},
		"refresh-expired": "auto",
		"retry-interval": RETRY_INTERVAL_MS,
	};
}

/** The Turnstile check for one page, which the form's focus warms up and its
 *  submit takes a token from. The page keeps one widget at a time. The check
 *  runs on the machine in captchaMachine.ts; this wrapper runs its effects. */
// oxlint-disable-next-line max-lines-per-function -- the check's state, its widget and its waiting takes share one widget; splitting them means threading it through parameters.
export function createCaptcha(action: CaptchaAction): Captcha {
	const key = siteKey();
	let state: CaptchaState = initialCaptcha;
	let widget: Widget | undefined;
	let isDisposed = false;
	const waiting = createWaitingTakes(giveUp);

	function send(event: CaptchaEvent) {
		state = captchaTransition(state, event);
		// A failed check answers every take at once: the submit shows why.
		if (state.kind === "failed") waiting.failAll();
		serveTake();
	}

	/** Hands the ready token to the first waiting take. The widget resets, so the
	 *  next token is a new check. */
	function serveTake() {
		const id = widget?.id;
		if (state.kind !== "ready" || id === undefined || waiting.isEmpty())
			return;
		if (Date.now() - state.solvedAt > TOKEN_MAX_AGE_MS) {
			send({ type: "expired" });
			restartCheck(id);
			return;
		}
		// Answered before the reset: a reset that fails must not cost this take
		// the token it already has.
		waiting.answerFirst(state.token);
		send({ type: "taken" });
		restartCheck(id);
	}

	function restartCheck(id: string) {
		if (resetWidget(id)) return;
		warn("Turnstile could not reset its widget");
		send({ type: "failed" });
	}

	function dropWidget() {
		if (widget === undefined) return;
		removeWidget(widget.id);
		widget.container.remove();
		widget = undefined;
	}

	/** A widget that gave no token within a whole deadline may be dead: the next
	 *  take renders a new one. A script that still loads is kept, because a
	 *  second tag would load it twice. */
	function giveUp() {
		if (state.kind !== "solving") return;
		dropWidget();
		send({ type: "failed" });
	}

	/** Renders one widget in its own container. A callback can fire while
	 *  render() still runs, so the widget id is read once render() returns. */
	function render(siteKeyValue: string) {
		if (isDisposed || widget !== undefined) return;
		const container = document.createElement("div");
		container.className = styles.container;
		document.body.append(container);
		const mine: Widget = { container };
		widget = mine;
		const rendered = renderInto(
			container,
			renderOptions({
				sitekey: siteKeyValue,
				action,
				isCurrent: () => widget === mine,
				send,
			})
		);
		if (rendered.isErr() || !rendered.value) {
			dropWidget();
			send({ type: "failed" });
			return;
		}
		mine.id = rendered.value;
		if (widget !== mine) {
			removeWidget(mine.id);
			return;
		}
		serveTake();
	}

	/** Loads the script, then renders. A failed load fails the check. */
	function start(siteKeyValue: string) {
		send({ type: "started" });
		void loadScript().then((loaded) => {
			if (isDisposed) return;
			if (!loaded) {
				send({ type: "failed" });
				return;
			}
			send({ type: "loaded" });
			render(siteKeyValue);
		});
	}

	function warmUp() {
		if (key === undefined || isDisposed) return;
		const isWithoutCheck =
			state.kind === "idle" ||
			(state.kind === "failed" && widget === undefined);
		if (isWithoutCheck) start(key);
	}

	function takeToken(): ResultAsync<string, string> {
		if (key === undefined) return errAsync(CAPTCHA_FAILED);
		const siteKeyValue = key;
		const token = new Promise<string | null>((resolve) => {
			if (isDisposed) {
				resolve(null);
				return;
			}
			waiting.add(resolve);
			if (state.kind === "failed") dropWidget();
			if (state.kind === "idle" || state.kind === "failed")
				start(siteKeyValue);
			serveTake();
		});
		return ResultAsync.fromSafePromise(token).andThen((value) =>
			value === null ? err(CAPTCHA_FAILED) : ok(value)
		);
	}

	onMount(() => {
		if (key === undefined) {
			// oxlint-disable-next-line eslint/no-console -- dev hint for a missing required env var
			console.warn(
				`VITE_TURNSTILE_SITE_KEY is not set — ${action} captcha will fail`
			);
			return;
		}
		void loadScript();
	});

	onCleanup(() => {
		isDisposed = true;
		dropWidget();
		waiting.failAll();
	});

	return { warmUp, takeToken };
}
