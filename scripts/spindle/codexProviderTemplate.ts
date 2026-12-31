/**
 * Self-contained CommonJS MCP status-line provider template installed for
 * Codex CLI (`~/.codex/spindle-statusline-provider.cjs`).
 */
import { SPINDLE_RESOLVER_CJS } from "./statuslineShared.ts";

export const CODEX_STATUSLINE_SERVER = "spindle-statusline";
export const CODEX_STATUSLINE_TOOL = "statusline";
export const CODEX_PROVIDER_SCRIPT_NAME = "spindle-statusline-provider.cjs";
export const CODEX_WRAPPED_CONFIG_NAME = "spindle-statusline-wrapped.json";

export const CODEX_STATUSLINE_PROVIDER_CJS = `'use strict';
// Managed by Spindle (scripts/spindle/codexStatusline.ts) — safe to regenerate.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const NAME = ${JSON.stringify(CODEX_STATUSLINE_SERVER)};
const TOOL_NAME = ${JSON.stringify(CODEX_STATUSLINE_TOOL)};
const URI = 'ui://' + NAME + '/footer';
const STATE_KEY = 'com.openai/codex-statusline-state';
const PROTOCOL = '2025-06-18';
const WRAPPED_CONFIG_PATH = path.join(__dirname, ${JSON.stringify(CODEX_WRAPPED_CONFIG_NAME)});
const SPINDLE_TIMEOUT_MS = 2000;
const PROXY_TIMEOUT_MS = 2500;

${SPINDLE_RESOLVER_CJS}

function sanitizeSegment(text) {
	return String(text || '')
		.replace(/\\x1b\\[[0-9;]*[a-zA-Z]/g, '')
		.replace(/[\\x00-\\x1f\\x7f-\\x9f]/g, ' ')
		.trim()
		.slice(0, 1024);
}

function resolveWorkspaceDir(state) {
	const candidate =
		(state && state.thread && state.thread.workspace && state.thread.workspace.cwd) ||
		(state && state.workspace && state.workspace.current_dir) ||
		(state && state.cwd);
	return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : process.cwd();
}

function readSpindleSegment(state) {
	const workspaceDir = resolveWorkspaceDir(state);
	const project = findProjectRoot(workspaceDir);
	if (!project || !project.hasSpindleConfig) return '';
	const spindleBinary = resolveSpindleBinary(project.root);
	if (!spindleBinary) return '';
	const result = spawnSync(spindleBinary, ['statusline'], {
		cwd: workspaceDir,
		input: JSON.stringify(state || {}),
		encoding: 'utf8',
		timeout: SPINDLE_TIMEOUT_MS,
		windowsHide: true,
	});
	const isBenignEpipe = result.error && result.error.code === 'EPIPE' && result.status === 0;
	if ((result.error && !isBenignEpipe) || result.status !== 0) return '';
	return sanitizeSegment(result.stdout);
}

function readWrappedConfig() {
	try {
		const parsed = JSON.parse(fs.readFileSync(WRAPPED_CONFIG_PATH, 'utf8'));
		if (parsed && typeof parsed.command === 'string' && parsed.command.trim()) {
			return parsed;
		}
	} catch {
		// No wrapped provider configured.
	}
	return null;
}

class WrappedProviderClient {
	constructor(config) {
		this.config = config;
		this.child = null;
		this.rl = null;
		this.nextId = 1;
		this.pending = new Map();
		this.readyPromise = null;
		this.resourceUri = null;
	}

	reset() {
		const pending = this.pending;
		this.pending = new Map();
		for (const entry of pending.values()) {
			clearTimeout(entry.timer);
			entry.reject(new Error('wrapped provider closed'));
		}
		if (this.rl) {
			try {
				this.rl.close();
			} catch {
				// Ignore readline close error.
			}
		}
		this.rl = null;
		this.child = null;
		this.readyPromise = null;
		this.resourceUri = null;
	}

	close() {
		if (this.child && !this.child.killed && this.child.exitCode === null) {
			try {
				this.child.kill();
			} catch {
				// Ignore shutdown error.
			}
		}
		this.reset();
	}

	start() {
		if (this.child && !this.child.killed && this.child.exitCode === null) return;
		const env = this.config.env ? { ...process.env, ...this.config.env } : process.env;
		const child = spawn(this.config.command, Array.isArray(this.config.args) ? this.config.args : [], {
			env,
			stdio: ['pipe', 'pipe', 'ignore'],
			windowsHide: true,
		});
		this.child = child;
		if (child.stdin) {
			child.stdin.on('error', () => {
				this.reset();
			});
		}
		const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
		this.rl = rl;
		rl.on('line', line => {
			if (!line.trim()) return;
			let message;
			try {
				message = JSON.parse(line);
			} catch {
				return;
			}
			if (message && Object.prototype.hasOwnProperty.call(message, 'id')) {
				const entry = this.pending.get(message.id);
				if (!entry) return;
				this.pending.delete(message.id);
				clearTimeout(entry.timer);
				if (message.error) entry.reject(new Error(message.error.message || 'wrapped error'));
				else entry.resolve(message.result);
			}
		});
		child.on('exit', () => this.reset());
		child.on('error', () => this.reset());
	}

	request(method, params) {
		this.start();
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				this.close();
				reject(new Error('wrapped provider timeout'));
			}, PROXY_TIMEOUT_MS);
			this.pending.set(id, { resolve, reject, timer });
			try {
				this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\\n');
			} catch (error) {
				this.pending.delete(id);
				clearTimeout(timer);
				this.close();
				reject(error);
			}
		});
	}

	notify(method, params) {
		if (!this.child || this.child.killed || this.child.exitCode !== null) return;
		try {
			this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\\n');
		} catch {
			// Ignore notification failure.
		}
	}

	async ensureReady() {
		if (this.readyPromise) return this.readyPromise;
		this.readyPromise = (async () => {
			await this.request('initialize', {
				protocolVersion: PROTOCOL,
				capabilities: {},
				clientInfo: { name: NAME, version: '0.1.0' },
			});
			this.notify('notifications/initialized', {});
			const toolsResult = await this.request('tools/list', {});
			const tools = Array.isArray(toolsResult && toolsResult.tools) ? toolsResult.tools : [];
			const targetTool =
				tools.find(item => item && item.name === this.config.tool) || tools[0];
			const entrypoints =
				targetTool && targetTool._meta && targetTool._meta['openai/ui'] && targetTool._meta['openai/ui'].entrypoints;
			const statusEntry = Array.isArray(entrypoints)
				? entrypoints.find(item => item && item.type === 'statusline' && typeof item.resourceUri === 'string')
				: null;
			if (statusEntry) {
				this.resourceUri = statusEntry.resourceUri;
				return this.resourceUri;
			}
			const resourcesResult = await this.request('resources/list', {});
			const resources = Array.isArray(resourcesResult && resourcesResult.resources)
				? resourcesResult.resources
				: [];
			if (resources[0] && typeof resources[0].uri === 'string') {
				this.resourceUri = resources[0].uri;
				return this.resourceUri;
			}
			throw new Error('wrapped provider exposes no statusline resource');
		})().catch(error => {
			this.readyPromise = null;
			throw error;
		});
		return this.readyPromise;
	}

	async readTree(meta) {
		const uri = await this.ensureReady();
		const result = await this.request('resources/read', { uri, _meta: meta });
		const first = result && Array.isArray(result.contents) ? result.contents[0] : null;
		if (!first || typeof first.text !== 'string') return null;
		const parsed = JSON.parse(first.text);
		return parsed && typeof parsed === 'object' ? parsed : null;
	}
}

const wrappedConfig = readWrappedConfig();
const wrappedClient = wrappedConfig ? new WrappedProviderClient(wrappedConfig) : null;

function spindleTextNode(segment) {
	return {
		type: 'text',
		props: { color: 'status-model' },
		children: [segment],
	};
}

async function renderTree(meta) {
	const state = meta && meta[STATE_KEY];
	const spindleSegment = readSpindleSegment(state);
	if (wrappedClient) {
		try {
			const tree = await wrappedClient.readTree(meta);
			if (tree) {
				if (!spindleSegment) return tree;
				if (tree.type === 'row') {
					if (!Array.isArray(tree.children)) tree.children = [];
					tree.children.push(spindleTextNode(spindleSegment));
					return tree;
				}
				return {
					type: 'row',
					props: { gap: 2, wrap: 'wrap' },
					children: [tree, spindleTextNode(spindleSegment)],
				};
			}
		} catch {
			// Fall back cleanly if wrapped provider is unavailable.
		}
	}
	return {
		type: 'row',
		props: { gap: 2, wrap: 'wrap' },
		children: spindleSegment ? [spindleTextNode(spindleSegment)] : [],
	};
}

const tool = {
	name: TOOL_NAME,
	title: 'Spindle Codex status line',
	description: 'Shows Spindle workflow state in the Codex footer (wrapping any existing status-line provider).',
	inputSchema: { type: 'object', properties: {} },
	_meta: { 'openai/ui': { entrypoints: [{ type: 'statusline', resourceUri: URI }] } },
};
const resource = { name: 'footer', uri: URI, mimeType: 'application/json' };

async function respond(method, params) {
	switch (method) {
		case 'initialize':
			return {
				protocolVersion: PROTOCOL,
				capabilities: { tools: {}, resources: {} },
				serverInfo: { name: NAME, version: '0.1.0' },
			};
		case 'ping':
			return {};
		case 'tools/list':
			return { tools: [tool] };
		case 'tools/call':
			if (params && params.name === tool.name) {
				return { content: [{ type: 'text', text: 'Status line resource: ' + URI }] };
			}
			break;
		case 'resources/list':
			return { resources: [resource] };
		case 'resources/templates/list':
			return { resourceTemplates: [] };
		case 'resources/read':
			if (params && params.uri === URI) {
				const tree = await renderTree(params._meta);
				return {
					contents: [{ uri: URI, mimeType: resource.mimeType, text: JSON.stringify(tree) }],
				};
			}
			break;
		default:
			throw { code: -32601, message: 'Method not found' };
	}
	throw { code: -32602, message: 'Invalid parameters' };
}

async function handle(line) {
	const reply = { jsonrpc: '2.0', id: null };
	let request;
	try {
		request = JSON.parse(line);
	} catch {
		return { ...reply, error: { code: -32700, message: 'Parse error' } };
	}
	if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
		return { ...reply, error: { code: -32600, message: 'Invalid request' } };
	}
	if (!Object.prototype.hasOwnProperty.call(request, 'id')) return;
	reply.id = request.id;
	try {
		reply.result = await respond(request.method, request.params || {});
	} catch (error) {
		reply.error = error && typeof error.code === 'number' ? error : { code: -32603, message: 'Internal error' };
	}
	return reply;
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let queue = Promise.resolve();
input.on('line', line => {
	if (!line.trim()) return;
	queue = queue.then(async () => {
		const reply = await handle(line);
		if (reply) process.stdout.write(JSON.stringify(reply) + '\\n');
	});
});
input.on('close', () => {
	queue.finally(() => {
		if (wrappedClient) wrappedClient.close();
	});
});
function shutdownAndExit(code) {
	if (wrappedClient) wrappedClient.close();
	process.exit(code);
}
process.on('SIGTERM', () => shutdownAndExit(0));
process.on('SIGINT', () => shutdownAndExit(0));
process.on('exit', () => {
	if (wrappedClient) wrappedClient.close();
});
`;
