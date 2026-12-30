import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import {
	buildEouPrompt,
	decideComplete,
	MAX_EOU_TOKENS,
	thresholdForLanguage,
} from "./eou-core.mjs";
import { Qwen2Tokenizer } from "./qwen-tokenizer.mjs";

async function loadOnnxRuntime() {
	try {
		return await import("onnxruntime-node");
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`onnxruntime-node 不可用：${message}`);
	}
}

export class EouRunner {
	constructor(modelDir, options = {}) {
		this.modelDir = modelDir;
		this.modelPath = options.modelPath ?? join(modelDir, "onnx", "model_q8.onnx");
		this.maxTokens = options.maxTokens ?? MAX_EOU_TOKENS;
		this.session = null;
		this.tokenizer = null;
		this.languages = {};
		this.ready = false;
		this.loadError = null;
		this.inputName = "input_ids";
	}

	async initialize() {
		try {
			await access(this.modelPath);
			const tokenizer = await Qwen2Tokenizer.fromFile(join(this.modelDir, "tokenizer.json"));
			let languages = {};
			try {
				languages = JSON.parse(await readFile(join(this.modelDir, "languages.json"), "utf8"));
			} catch {
				languages = {};
			}
			const ort = await loadOnnxRuntime();
			const cpuCount = typeof navigator !== "undefined" && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
			const intraOpNumThreads = Math.max(1, Math.min(Math.ceil(cpuCount / 2), 4));
			const session = await ort.InferenceSession.create(this.modelPath, {
				executionProviders: ["cpu"],
				graphOptimizationLevel: "all",
				intraOpNumThreads,
				interOpNumThreads: 1,
			});
			this.inputName = session.inputNames?.includes("input_ids") ? "input_ids" : session.inputNames?.[0] ?? "input_ids";
			this.tokenizer = tokenizer;
			this.languages = languages;
			this.session = session;
			this.ready = true;
		} catch (error) {
			this.loadError = error instanceof Error ? error.message : String(error);
			this.ready = false;
			throw error;
		}
	}

	health() {
		return {
			ok: this.ready,
			model: "livekit-turn-detector",
			modelPath: this.modelPath,
			...(this.ready ? {} : { error: this.loadError ?? "模型尚未加载" }),
		};
	}

	async predict(text, history = [], lang = "zh") {
		if (!this.ready || !this.session || !this.tokenizer) {
			throw new Error(this.loadError ?? "EOU 模型尚未就绪");
		}
		const started = performance.now();
		const threshold = thresholdForLanguage(this.languages, lang);
		const trimmed = typeof text === "string" ? text.trim() : "";
		if (!trimmed) {
			return { probability: 0, threshold, complete: false, ms: 0 };
		}
		const prompt = buildEouPrompt(trimmed, history);
		const ids = this.tokenizer.encode(prompt, { maxLength: this.maxTokens });
		if (ids.length === 0) {
			return { probability: 0, threshold, complete: false, ms: Math.round(performance.now() - started) };
		}
		const ort = await loadOnnxRuntime();
		const tensor = new ort.Tensor("int64", BigInt64Array.from(ids.map((id) => BigInt(id))), [1, ids.length]);
		const outputs = await this.session.run({ [this.inputName]: tensor });
		const outputName = this.session.outputNames?.[0];
		const output = outputs[outputName] ?? Object.values(outputs)[0];
		const data = output?.data;
		const raw = data && data.length > 0 ? Number(data[data.length - 1]) : 0;
		const probability = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0;
		const ms = Math.round(performance.now() - started);
		return { probability, threshold, complete: decideComplete(probability, threshold), ms };
	}
}
