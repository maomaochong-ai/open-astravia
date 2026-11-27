import { describe, expect, it } from "vitest";
import {
	createUnavailableModel,
	DEFAULT_UNAVAILABLE_MODEL_MESSAGE,
	guardUnavailableModelStream,
	isUnavailableModel,
} from "./unavailable-model.js";

/**
 * 占位模型只为一件事存在：一个模型都没有时，恢复旧会话仍然能打开看历史。
 * 两条边界：识别得出来（宿主据此不给界面显示），发请求一定失败且文案可本地化（不会打到网络）。
 */
describe("占位模型", () => {
	it("识别自己，不误伤真实模型", () => {
		expect(isUnavailableModel(createUnavailableModel())).toBe(true);
		expect(isUnavailableModel({ provider: "openai" })).toBe(false);
		expect(isUnavailableModel(undefined)).toBe(false);
	});

	it("占位模型的请求在发出前就失败，并带上宿主给的文案", () => {
		const stream = guardUnavailableModelStream(undefined, () => "去设置里配一个模型");

		expect(() => stream(createUnavailableModel(), { messages: [] } as never, { apiKey: "" } as never)).toThrowError(
			"去设置里配一个模型",
		);
	});

	it("没给文案时用默认句，且不误伤真实模型", () => {
		const calls: unknown[] = [];
		const stream = guardUnavailableModelStream((model, _context, _options) => {
			calls.push(model);
			throw new Error("delegated");
		});

		expect(() => stream(createUnavailableModel(), {} as never, {} as never)).toThrowError(
			DEFAULT_UNAVAILABLE_MODEL_MESSAGE,
		);
		expect(calls).toHaveLength(0);

		expect(() => stream({ provider: "openai" } as never, {} as never, {} as never)).toThrowError("delegated");
		expect(calls).toHaveLength(1);
	});
});
