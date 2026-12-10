import { afterEach, describe, expect, it } from "vitest";
import { requestReview, resetTurnReviews, takeReviewRequest } from "../src/git/turnReview";

/**
 * turn 卡发的「显示审阅」请求与面板领取请求时的 cwd 来自两个地方（会话与活动面板），
 * 同一个目录可能只差一个分隔符。按原字符串比较时，请求会永远停在队列里：面板开出来了，
 * 却停在变更页而不是本轮审阅。
 */
describe("审阅请求的键", () => {
	afterEach(() => resetTurnReviews());

	it("反斜杠与正斜杠写法能对上", () => {
		requestReview("C:\\work\\app", "src/a.ts");

		expect(takeReviewRequest("C:/work/app")).toEqual({ path: "src/a.ts" });
	});

	it("领取后不会留给下一个请求", () => {
		requestReview("C:\\work\\app");

		expect(takeReviewRequest("C:/work/app")).toEqual({ path: null });
		expect(takeReviewRequest("C:/work/app")).toBeUndefined();
	});

	it("别的目录不会领走请求", () => {
		requestReview("C:\\work\\app");

		expect(takeReviewRequest("C:/work/other")).toBeUndefined();
		expect(takeReviewRequest("C:/work/app")).toEqual({ path: null });
	});
});
