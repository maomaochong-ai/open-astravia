import { afterEach, describe, expect, it, vi } from "vitest";
import { bytesToBase64, bytesToBase64Async } from "../src/shared/binary";

/** 比同步版的分块（32KB）大，且不是 3 的倍数：分块边界与补位都走到。 */
const sample = Uint8Array.from({ length: 100_001 }, (_, index) => (index * 31 + 7) % 256);

type WithNative = { toBase64?: unknown };

/** 这台 Electron 没有原生 toBase64；跑测试的 Node 可能有，摘掉它才走得到要测的那条路。 */
function withoutNativeToBase64<T>(run: () => Promise<T>): Promise<T> {
	const proto = Uint8Array.prototype as WithNative;
	const native = Object.getOwnPropertyDescriptor(proto, "toBase64");
	if (native) delete proto.toBase64;
	return run().finally(() => {
		if (native) Object.defineProperty(proto, "toBase64", native);
	});
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("bytesToBase64Async", () => {
	it("没有原生 toBase64 时 FileReader 编出来的结果与同步版一字不差", async () => {
		expect(await withoutNativeToBase64(() => bytesToBase64Async(sample))).toBe(bytesToBase64(sample));
	});

	it("没有原生 toBase64 时用的是 FileReader 给的结果，不在主线程上自己算", async () => {
		/** 只吐一个认得出来的结果：拿到它就说明编码是交出去的。 */
		class MarkedReader {
			result: string | null = null;
			onload: (() => void) | null = null;
			readAsDataURL(): void {
				this.result = "data:application/octet-stream;base64,ZnJvbS1yZWFkZXI=";
				queueMicrotask(() => this.onload?.());
			}
		}
		vi.stubGlobal("FileReader", MarkedReader);
		expect(await withoutNativeToBase64(() => bytesToBase64Async(sample))).toBe("ZnJvbS1yZWFkZXI=");
	});

	it("空内容得到空串", async () => {
		expect(await withoutNativeToBase64(() => bytesToBase64Async(new Uint8Array()))).toBe("");
	});

	it("没有 FileReader 的环境退回同步版", async () => {
		vi.stubGlobal("FileReader", undefined);
		expect(await withoutNativeToBase64(() => bytesToBase64Async(sample))).toBe(bytesToBase64(sample));
	});
});
