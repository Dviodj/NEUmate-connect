/**
 * dsh-dumate-connect
 *
 * 把百度搭子 DuMate 桌面客户端里的模型与额度接入 DeepSeek Harness。
 * 做法与 dsh-workbuddy-connect 相同：不碰账号密码，复用客户端已登录的本地通道。
 *
 * DuMate 桌面端在本机启动一个 OpenAI 兼容代理：
 *   POST http://127.0.0.1:<动态端口>/api/qianfanproxy/v1/chat/completions
 * 端口记录在客户端的 opencode.json 里，鉴权固定为 Bearer nokey（靠客户端登录态）。
 * 本插件动态发现端口与模型列表，注册为 DSH 的一个 provider。
 *
 * @module dsh-dumate-connect
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import net from "node:net";
import { createProvider } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { PiAiAdapter } from "@deepseek-ai/dsh-llm-pi-ai";
import { resolveRetryPolicy } from "@deepseek-ai/dsh-llm";

/** Stable Cordis plugin name. */
export const name = "llm-dumate";
/** The model registry required before the provider can register. */
export const inject = ["llm"];

const PROVIDER_ID = "dumate";
const DISPLAY_NAME = "DuMate";
const STREAM_IDLE_TIMEOUT_MS = 300000;
const REQUEST_IMAGE_BUDGETS = {
	maxRequestImageBytes: 20971520,
	requestImagePixelBudget: 4194304,
	requestImageMaxBytes: 1048576
};
const NO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const INERT_AUTH = {
	credentials: {
		async read() {},
		async list() {
			return [];
		},
		async modify() {
			throw new Error("dsh-dumate-connect: the dumate route has no pi-ai credential lifecycle");
		},
		async delete() {}
	},
	authContext: {
		async env() {},
		async fileExists() {
			return false;
		}
	}
};

function appRoot() {
	const base = process.env.APPDATA || process.env.HOME || ".";
	return join(base, "qianfan-desktop-app");
}

function readJson(path) {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return undefined;
	}
}

function profileDirs() {
	const xdg = join(appRoot(), "qianfan_desk_xdg");
	if (!existsSync(xdg)) return [];
	try {
		return readdirSync(xdg)
			.map((entry) => join(xdg, entry))
			.filter((dir) => {
				try {
					return statSync(dir).isDirectory();
				} catch {
					return false;
				}
			});
	} catch {
		return [];
	}
}

/** opencode.json paths of every DuMate profile, newest first. */
function opencodeConfigs() {
	return profileDirs()
		.map((dir) => join(dir, "config", "opencode", "opencode.json"))
		.filter((path) => existsSync(path))
		.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
}

/** The backend port the DuMate desktop client is currently serving. */
export function discoverPort() {
	if (process.env.DUMATE_BACKEND_PORT) return Number(process.env.DUMATE_BACKEND_PORT);
	for (const cfg of opencodeConfigs()) {
		const base = readJson(cfg)?.provider?.QianfanPersonalQuota?.options?.baseURL;
		if (typeof base === "string") {
			const match = /127\.0\.0\.1:(\d+)/.exec(base);
			if (match) return Number(match[1]);
		}
	}
	const log = join(appRoot(), "log", "electron.log");
	if (existsSync(log)) {
		try {
			const lines = readFileSync(log, "utf8").split("\n");
			for (let i = lines.length - 1; i >= 0; i -= 1) {
				const match = /\[Backend\] Started on port (\d+)/.exec(lines[i]);
				if (match) return Number(match[1]);
			}
		} catch {
			/* ignore */
		}
	}
	return undefined;
}

/** Models the DuMate client exposes, preferring its own model cache. */
export function readModels() {
	const models = [];
	const seen = new Set();
	for (const dir of profileDirs()) {
		const cache = readJson(join(dir, "config", "desktop-main", "model-cache.json"));
		for (const entry of cache?.models ?? []) {
			const id = entry.modelKey || entry.modelID;
			if (!id || seen.has(id)) continue;
			seen.add(id);
			models.push({
				id,
				name: entry.displayName || id,
				contextWindow: entry.contextTokens,
				maxTokens: entry.outputTokens
			});
		}
	}
	if (models.length > 0) return models;
	for (const cfg of opencodeConfigs()) {
		const declared = readJson(cfg)?.provider?.QianfanPersonalQuota?.models;
		if (!declared) continue;
		for (const id of Object.keys(declared)) {
			if (seen.has(id)) continue;
			seen.add(id);
			models.push({ id, name: id });
		}
	}
	return models;
}

function baseUrlFor(port) {
	return `http://127.0.0.1:${port}/api/qianfanproxy/v1`;
}

function toPiModel(info, baseUrl) {
	return {
		id: info.id,
		name: info.name,
		api: "openai-completions",
		provider: PROVIDER_ID,
		baseUrl,
		input: ["text"],
		cost: NO_COST,
		contextWindow: info.contextWindow ?? 200000,
		maxTokens: info.maxTokens ?? 32000,
		compat: { maxTokensField: "max_tokens" }
	};
}

/** Whether the DuMate desktop backend is accepting connections on `port`. */
export function portAlive(port, timeoutMs = 1200) {
	return new Promise((resolve) => {
		if (!port) return resolve(false);
		const socket = net.connect({ host: "127.0.0.1", port });
		const done = (alive) => {
			socket.removeAllListeners();
			socket.destroy();
			resolve(alive);
		};
		socket.setTimeout(timeoutMs);
		socket.once("connect", () => done(true));
		socket.once("timeout", () => done(false));
		socket.once("error", () => done(false));
	});
}

/**
 * The `dumate` pi-ai provider: one adapter registered into the Harness LLM
 * seam. Models and the base URL are re-read on every `getModels()` so a
 * restarted DuMate client (new port) or a changed model list applies without
 * restarting DSH.
 */
export function createDumateAdapter(state) {
	const buildModels = () => {
		if (!state.alive || !state.port) return [];
		const baseUrl = baseUrlFor(state.port);
		return readModels().map((info) => toPiModel(info, baseUrl));
	};
	const provider = {
		...createProvider({
			id: PROVIDER_ID,
			name: DISPLAY_NAME,
			auth: {
				apiKey: {
					name: "DuMate local proxy token",
					async resolve({ credential }) {
						const apiKey = credential?.key;
						return apiKey === undefined || apiKey.length === 0
							? undefined
							: { auth: { apiKey }, source: "DuMate" };
					}
				}
			},
			models: buildModels(),
			api: openAICompletionsApi()
		}),
		getModels: () => buildModels()
	};
	const profile = {
		provider: PROVIDER_ID,
		displayName: DISPLAY_NAME,
		streamIdleTimeoutMs: STREAM_IDLE_TIMEOUT_MS,
		retryPolicy: resolveRetryPolicy(undefined, "dsh-dumate-connect retryPolicy"),
		configuredMaxTokens: new Map(),
		modelErrors: new Map(),
		...REQUEST_IMAGE_BUDGETS,
		piProvider: provider
	};
	let profiles = new Map([[PROVIDER_ID, profile]]);
	return {
		adapter: new PiAiAdapter({
			profiles: () => profiles,
			auth: INERT_AUTH,
			resolveApiKey: async () => "nokey"
		}),
		invalidate: () => {
			profiles = new Map([[PROVIDER_ID, profile]]);
		}
	};
}

/** Cordis plugin entry. */
export function apply(ctx) {
	const state = { port: discoverPort(), alive: true };
	const dumate = createDumateAdapter(state);
	const refresh = () => {
		dumate.invalidate();
		ctx.emit("llm/adapters-updated");
	};
	const release = ctx.llm.registerAdapter([PROVIDER_ID], dumate.adapter);
	ctx.effect(() => () => release());

	let stopped = false;
	let lastPort = state.port;
	let lastAlive = state.alive;
	const poll = async () => {
		if (stopped) return;
		const port = discoverPort();
		const alive = await portAlive(port);
		if (stopped) return;
		if (port !== lastPort || alive !== lastAlive) {
			state.port = port;
			state.alive = alive;
			lastPort = port;
			lastAlive = alive;
			refresh();
			ctx.logger?.info?.(
				`dsh-dumate-connect: DuMate backend ${alive ? `ready on port ${port}` : "not reachable"}`
			);
		}
	};
	void poll();
	const timer = setInterval(() => void poll(), 15000);
	ctx.effect(() => () => {
		stopped = true;
		clearInterval(timer);
	});
	ctx.logger?.info?.(
		`dsh-dumate-connect: registered provider "${PROVIDER_ID}" (${readModels().length} models)`
	);
}
