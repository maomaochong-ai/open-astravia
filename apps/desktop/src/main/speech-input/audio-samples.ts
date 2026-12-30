/**
 * 把跨 IPC / MessagePort 传来的音频统一收窄成 Float32Array。
 *
 * 渲染进程与 utilityProcess 在不同平台上可能把 Float32Array 还原成不同的
 * 视图类型（或数组化对象），直接 `instanceof Float32Array` 会把真实语音全部丢掉，
 * 表现就是「麦克风在收音、状态是聆听中，但一个字都不出来」。这里兼容所有常见形态。
 */
export function normalizeAudioSamples(raw: unknown): Float32Array | null {
	if (raw instanceof Float32Array) return raw;
	if (raw instanceof ArrayBuffer) {
		if (raw.byteLength % Float32Array.BYTES_PER_ELEMENT !== 0) return null;
		return new Float32Array(raw.slice(0));
	}
	if (ArrayBuffer.isView(raw)) {
		const view = raw as ArrayBufferView;
		const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
		if (bytes.byteLength % Float32Array.BYTES_PER_ELEMENT !== 0) return null;
		const copy = new Uint8Array(bytes);
		return new Float32Array(copy.buffer);
	}
	if (Array.isArray(raw)) {
		if (!raw.every((value) => typeof value === "number" && Number.isFinite(value))) return null;
		return Float32Array.from(raw as number[]);
	}
	if (typeof raw === "object" && raw !== null) {
		const record = raw as { length?: unknown } & Record<number, unknown>;
		const length = record.length;
		if (typeof length !== "number" || !Number.isInteger(length) || length < 0) return null;
		const out = new Float32Array(length);
		for (let index = 0; index < length; index += 1) {
			const value = record[index];
			if (typeof value !== "number" || !Number.isFinite(value)) return null;
			out[index] = value;
		}
		return out;
	}
	return null;
}
