// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const redeemCodeMock = vi.hoisted(() => vi.fn());
vi.mock("@shared/lib/api", () => ({ redeemCode: redeemCodeMock }));
vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, options?: Record<string, unknown>) =>
			options === undefined ? key : `${key}:${String(options.amount ?? "")}`,
		i18n: { exists: () => true },
	}),
}));

import { RedeemCodeCard } from "./RedeemCodeCard";

function mount(): void {
	render(
		<Provider store={createStore()}>
			<RedeemCodeCard />
		</Provider>,
	);
}

describe("账户页兑换码卡片", () => {
	beforeEach(() => {
		redeemCodeMock.mockReset();
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				subscription: { getStatus: vi.fn(async () => ({ status: null })) },
			},
		});
	});
	afterEach(cleanup);

	it("空输入提示错误，不发请求", async () => {
		mount();
		fireEvent.click(screen.getByRole("button", { name: "redeemAction" }));
		expect(redeemCodeMock).not.toHaveBeenCalled();
		expect(screen.getByRole("alert").textContent).toBe("redeemEmpty");
	});

	it("提交兑换码后展示成功结果并刷新订阅状态", async () => {
		redeemCodeMock.mockResolvedValueOnce({
			redeemed: true,
			granted: { quotaTokens: 1000000, budgetCost: 0 },
			orgGrants: { tokens: 1000000, cost: 0 },
		});
		mount();
		fireEvent.change(document.querySelector("[data-redeem-code-input]") as HTMLInputElement, {
			target: { value: "  RDM-AAAA-BBBB-CCCC-DDDD  " },
		});
		fireEvent.click(screen.getByRole("button", { name: "redeemAction" }));

		await waitFor(() => expect(redeemCodeMock).toHaveBeenCalledTimes(1));
		expect(redeemCodeMock).toHaveBeenCalledWith("RDM-AAAA-BBBB-CCCC-DDDD");
		await waitFor(() => expect(screen.getByRole("status").textContent).toContain("redeemSuccess"));
		expect(screen.getByRole("status").textContent).toContain("1,000,000 token");
		expect(window.astravia.subscription.getStatus).toHaveBeenCalled();
	});

	it("兑换失败展示错误信息", async () => {
		redeemCodeMock.mockRejectedValueOnce(new Error("兑换码已使用"));
		mount();
		fireEvent.change(document.querySelector("[data-redeem-code-input]") as HTMLInputElement, {
			target: { value: "RDM-AAAA-BBBB-CCCC-DDDD" },
		});
		fireEvent.click(screen.getByRole("button", { name: "redeemAction" }));
		await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("兑换码已使用"));
	});
});
