import { afterEach, describe, expect, it } from "vitest";
import { requestReview, resetTurnReviews, takeReviewRequest } from "../src/git/turnReview";

/**
 * turn 卡发的「显示审阅」请求由审阅键领取：同一会话的键必须一致，
 * 不同会话的请求不能互相领走。面板开出来时停在哪个会话，就领取哪个键。
 */
describe("审阅请求的键", () => {
	afterEach(() => resetTurnReviews());

	it("按原样的审阅键领取请求", () => {
		requestReview("session-1", "src/a.ts");

		expect(takeReviewRequest("session-1")).toEqual({ path: "src/a.ts" });
	});

	it("领取后不会留给下一个请求", () => {
		requestReview("session-1");

		expect(takeReviewRequest("session-1")).toEqual({ path: null });
		expect(takeReviewRequest("session-1")).toBeUndefined();
	});

	it("别的会话不会领走请求", () => {
		requestReview("session-1");

		expect(takeReviewRequest("session-2")).toBeUndefined();
		expect(takeReviewRequest("session-1")).toEqual({ path: null });
	});
});
