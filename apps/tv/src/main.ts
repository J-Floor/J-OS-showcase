import { invariant } from "@j-os/result";
import { createPlayer, type Player } from "@j-os/tv-player";
import "@j-os/tv-player/player.css";

import "./app.css";
import "./scenes/scenes.css";
import "./scenes/christmas.css";
import "./scenes/party.css";
import { createDemo, type Demo } from "./demo.ts";
import { initMenu, registerRemoteKeys } from "./menu.ts";
import { runPairing, type Pairing } from "./pairing.ts";
import { createCoverBackend, OFF_CLASS } from "./power.ts";
import {
	createPowerController,
	type PowerController,
} from "./powerController.ts";
import { christmasScenes } from "./scenes/christmas.ts";
import { createSceneLayer, type SceneLayer } from "./scenes/layer.ts";
import { partyScenes } from "./scenes/party.ts";
import type { Scene } from "./scenes/scene.ts";
import {
	SCENE_SETS,
	storage,
	type DisplayMode,
	type SceneSet,
} from "./storage.ts";
import { runSync, type Sync } from "./sync.ts";

const root = document.querySelector<HTMLElement>("#app");
invariant(root, "#app is missing");
const app = root;

let pairing: Pairing | undefined;
let sync: Sync | undefined;
let player: Player | undefined;
let power: PowerController | undefined;
let demo: Demo | undefined;
/** The mounted layers, one per scene set; empty while pairing. */
let layers: Partial<Record<SceneSet, SceneLayer>> = {};

const SCENES: Record<SceneSet, readonly Scene[]> = {
	christmas: christmasScenes,
	party: partyScenes,
};

function createLayer(set: SceneSet): SceneLayer {
	return createSceneLayer({
		set,
		scenes: SCENES[set],
		isRunning: () => !app.classList.contains(OFF_CLASS),
		store: {
			get: (count) => storage.getSceneIndex(set, count),
			set: (index) => {
				storage.setSceneIndex(set, index);
			},
		},
	});
}

/** Demo and the scene sets cover the (still running) slideshow; the power cover hides them like everything else in #app. */
function applyMode(mode: DisplayMode): void {
	if (!demo) return;
	demo.element.hidden = mode !== "demo";
	demo.show("logo");
	for (const set of SCENE_SETS) layers[set]?.setActive(mode === set);
}

/** Left/right flip the demo's pages or step the active scene set; consumed only while one of them is on screen. */
function onSideKey(direction: -1 | 1): boolean {
	if (demo && !demo.element.hidden) {
		demo.show(direction === 1 ? "links" : "logo");
		return true;
	}
	const layer = SCENE_SETS.map((set) => layers[set]).find((candidate) =>
		candidate?.isActive()
	);
	if (!layer) return false;
	layer.step(direction);
	return true;
}

function stopAll(): void {
	pairing?.stop();
	sync?.stop();
	player?.destroy();
	power?.stop();
	for (const set of SCENE_SETS) layers[set]?.stop();
	layers = {};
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
	for (const set of SCENE_SETS) {
		const layer = createLayer(set);
		layers[set] = layer;
		app.append(layer.element);
	}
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
	onSideKey,
	onModeChange: (mode) => {
		storage.setMode(mode);
		applyMode(mode);
	},
});

const stored = storage.getToken();
if (stored) startSync(stored);
else startPairing();
