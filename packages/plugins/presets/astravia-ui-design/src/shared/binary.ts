/**
 * Fast binary <-> base64 helpers shared across export, import, mockup, history, and payload transfer.
 *
 * Uses native V8 Uint8Array.prototype.toBase64 / Uint8Array.fromBase64 (Chromium 140+ / Electron)
 * or Node Buffer when available, falling back to a chunked lookup encoder/decoder without
 * O(N) per-byte string concatenation.
 */

type NativeUint8Array = Uint8Array & { toBase64?: () => string };
type NativeUint8ArrayCtor = Uint8ArrayConstructor & { fromBase64?: (value: string) => Uint8Array };

interface NodeBufferLike {
	from(input: string, encoding: string): Uint8Array;
	from(input: ArrayBufferLike, byteOffset: number, byteLength: number): Uint8Array & { toString(encoding: string): string };
}

const nodeBuffer: NodeBufferLike | undefined =
	typeof globalThis === "object" && "Buffer" in globalThis
		? (globalThis as unknown as { Buffer?: NodeBufferLike }).Buffer
		: undefined;

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_DECODE = new Uint8Array(128).fill(255);
for (let i = 0; i < B64_ALPHABET.length; i++) {
	B64_DECODE[B64_ALPHABET.charCodeAt(i)] = i;
}

export function dataUrlBase64Payload(dataUrl: string): string {
	const comma = dataUrl.indexOf(",");
	return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

export function base64ToBytes(base64: string): Uint8Array {
	const ctor = Uint8Array as NativeUint8ArrayCtor;
	if (typeof ctor.fromBase64 === "function") {
		return ctor.fromBase64(base64);
	}
	if (nodeBuffer) {
		const buf = nodeBuffer.from(base64, "base64");
		return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
	}
	const binary = atob(base64);
	const len = binary.length;
	const bytes = new Uint8Array(len);
	for (let i = 0; i < len; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

export function dataUrlToBytes(dataUrl: string): Uint8Array {
	return base64ToBytes(dataUrlBase64Payload(dataUrl));
}

export function bytesToBase64(bytes: Uint8Array): string {
	if (bytes.byteLength === 0) return "";
	const native = bytes as NativeUint8Array;
	if (typeof native.toBase64 === "function") {
		return native.toBase64();
	}
	if (nodeBuffer) {
		return nodeBuffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
	}
	const CHUNK = 0x8000;
	const parts: string[] = [];
	for (let i = 0; i < bytes.length; i += CHUNK) {
		parts.push(String.fromCharCode(...bytes.subarray(i, i + CHUNK)));
	}
	return btoa(parts.join(""));
}

/**
 * 大块字节（导出的 zip、PDF，动辄几 MB）转 base64：交给浏览器原生的 FileReader 编码，不在页面
 * 主线程上跑 JS 的分块 btoa——没有原生 toBase64 的 Electron 里，5.4MB 的 zip 走同步版是一次
 * 78ms 的长任务，画布手势当场卡一下（12-10 实测）。没有 FileReader 的环境退回同步版。
 */
export function bytesToBase64Async(bytes: Uint8Array): Promise<string> {
	if (typeof FileReader === "undefined" || typeof (bytes as NativeUint8Array).toBase64 === "function") {
		return Promise.resolve(bytesToBase64(bytes));
	}
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () =>
			typeof reader.result === "string" ? resolve(dataUrlBase64Payload(reader.result)) : reject(new Error("base64 encode failed"));
		reader.onerror = () => reject(reader.error ?? new Error("base64 encode failed"));
		reader.readAsDataURL(new Blob([bytes as Uint8Array<ArrayBuffer>]));
	});
}

/**
 * Fast PNG/JPEG pixel dimension reader from raw base64/dataUrl without decoding the full bitmap.
 * Returns null if format is unrecognized or truncated.
 */
export function probeImageDimensionsFromDataUrl(dataUrl: string): { width: number; height: number } | null {
	const payload = dataUrlBase64Payload(dataUrl);
	if (payload.length < 32) return null;
	// PNG IHDR is in the first 24 bytes (32 base64 chars)
	if (dataUrl.startsWith("data:image/png")) {
		const head = base64ToBytes(payload.slice(0, 36));
		if (head.length >= 24 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) {
			const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
			const width = view.getUint32(16, false);
			const height = view.getUint32(20, false);
			if (width > 0 && height > 0) return { width, height };
		}
		return null;
	}
	// JPEG SOF0/SOF2 marker is almost always in the first 64KB of headers
	if (dataUrl.startsWith("data:image/jpeg") || dataUrl.startsWith("data:image/jpg")) {
		const maxChars = Math.min(payload.length, 87_384); // ~64KB raw, aligned to 4
		const aligned = maxChars - (maxChars % 4);
		if (aligned < 16) return null;
		const head = base64ToBytes(payload.slice(0, aligned));
		if (head.length < 4 || head[0] !== 0xff || head[1] !== 0xd8) return null;
		let offset = 2;
		while (offset + 4 < head.length) {
			if (head[offset] !== 0xff) break;
			const marker = head[offset + 1]!;
			offset += 2;
			if (marker === 0xd9 || marker === 0xda) break;
			if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
			if (offset + 2 > head.length) break;
			const segLen = (head[offset]! << 8) | head[offset + 1]!;
			if (
				(marker >= 0xc0 && marker <= 0xc3) ||
				(marker >= 0xc5 && marker <= 0xc7) ||
				(marker >= 0xc9 && marker <= 0xcb) ||
				(marker >= 0xcd && marker <= 0xcf)
			) {
				if (offset + 7 <= head.length) {
					const height = (head[offset + 3]! << 8) | head[offset + 4]!;
					const width = (head[offset + 5]! << 8) | head[offset + 6]!;
					if (width > 0 && height > 0) return { width, height };
				}
				break;
			}
			offset += segLen;
		}
	}
	return null;
}
