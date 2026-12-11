import { invariant } from "@j-os/result";
import { createPlayer, type Player } from "@j-os/tv-player";
import "@j-os/tv-player/player.css";

import "./app.css";
import { createDemo, type Demo } from "./demo.ts";
import { initMenu, registerRemoteKeys } from "./menu.ts";
import { runPairing, type Pairing } from "./pairing.ts";
import { createCoverBackend, OFF_CLASS } from "./power.ts";
import {
	createPowerController,
	type PowerController,
} from "./powerController.ts";
import { storage, type DisplayMode } from "./storage.ts";
import { runSync, type Sync } from "./sync.ts";

const root = document.querySelector<HTMLElement>("#app");
invariant(root, "#app is missing");
const app = root;

let pairing: Pairing | undefined;
let sync: Sync | undefined;
let player: Player | undefined;
let power: PowerController | undefined;
let demo: Demo | undefined;

/** Demo mode covers the (still running) slideshow; the power cover hides it like everything else in #app. */
function applyMode(mode: DisplayMode): void {
	if (!demo) return;
	demo.element.hidden = mode !== "demo";
	demo.show("logo");
}

/** Left/right flip the demo's pages, only while the demo is on screen. */
function flipDemo(direction: -1 | 1): boolean {
	if (!demo || demo.element.hidden) return false;
	demo.show(direction === 1 ? "links" : "logo");
	return true;
}

function stopAll(): void {
	pairing?.stop();
	sync?.stop();
	player?.destroy();
	power?.stop();
	pairing = sync = player = power = demo = undefined;
	// The cover only exists once a schedule is applied; pairing must never be hidden.
	app.classList.remove(OFF_CLASS);
	// Not replaceChildren: it needs Chrome 86, the Tizen 6 TV runs 76.
	app.textContent = "";
}

function startPairing(): void {
	stopAll();
	pairing = runPairing({ root: app, onPaired: startSync });
}

function startSync(token: string): void {
	stopAll();
	const stage = document.createElement("div");
	stage.className = "tvp-stage stage";
	app.append(stage);
	demo = createDemo();
	app.append(demo.element);
	applyMode(storage.getMode());
	player = createPlayer(stage, { slides: [], transition: "fade" });
	const controller = createPowerController(createCoverBackend(app));
	power = controller;
	sync = runSync({
		token,
		root: app,
		player,
		onUnauthorized: startPairing,
		onSchedule: (value) => {
			controller.setSchedule(value);
		},
		onTick: () => {
			controller.refresh();
		},
	});
}

// Any remote key opens the menu (Resume / Exit), in pairing and while playing.
registerRemoteKeys();
initMenu({
	getMode: () => storage.getMode(),
	onSideKey: flipDemo,
	onModeChange: (mode) => {
		storage.setMode(mode);
		applyMode(mode);
	},
});

const stored = storage.getToken();
if (stored) startSync(stored);
else startPairing();
