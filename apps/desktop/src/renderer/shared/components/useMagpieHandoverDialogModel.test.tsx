// @vitest-environment jsdom
import { magpieHandoverDialogAtom } from "@shared/store/magpie-handover-atoms";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAGPIE_PLUGIN_NAME, useMagpieHandoverDialogModel } from "./useMagpieHandoverDialogModel";

vi.mock("react-i18next", () => {
	const translation = { t: (key: string) => key };
	return { useTranslation: () => translation };
});

// 主进程这次要给的提示、界面领取的次数、写进剪贴板的内容、打开的链接,都按事实记下来。
let nextNotice: { defaultModelCleared: boolean; noProvidersLeft: boolean } | null = null;
let noticesTaken = 0;
const clipboardWrites: string[] = [];
// 弹窗已经不再打开外部链接；这里保留 `shell` 只是让 window 的形状跟宿主一致。
const takeMagpieHandoverNotice = async () => {
	noticesTaken += 1;
	return nextNotice;
};
const openExternal = async (_url: string) => {};
const writeText = async (text: string) => {
	clipboardWrites.push(text);
};

vi.stubGlobal(
	"window",
	Object.assign(globalThis.window, { astravia: { models: { takeMagpieHandoverNotice }, shell: { openExternal } } }),
);
Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText }, configurable: true });

// 每个用例一份独立的 jotai store,免得上一个用例的弹窗状态带过来。
function renderModel() {
	const store = createStore();
	const wrapper = ({ children }: { children: ReactNode }) => createElement(Provider, { store }, children);
	return { store, ...renderHook(() => useMagpieHandoverDialogModel(), { wrapper }) };
}

describe("Magpie 接入方式变化提示", () => {
	beforeEach(() => {
		nextNotice = null;
		noticesTaken = 0;
		clipboardWrites.length = 0;
	});

	it("本次启动删过旧配置时弹出,并说明默认模型被清掉了", async () => {
		nextNotice = { defaultModelCleared: true, noProvidersLeft: false };
		const { result } = renderModel();
		await waitFor(() => expect(result.current.visible).toBe(true));
		expect(result.current.defaultModelCleared).toBe(true);
		expect(result.current.noProvidersLeft).toBe(false);

		act(() => result.current.onClose());
		expect(result.current.visible).toBe(false);
	});

	it("删掉的是唯一的服务商时,讲明接入前发不了消息", async () => {
		nextNotice = { defaultModelCleared: true, noProvidersLeft: true };
		const { result } = renderModel();
		await waitFor(() => expect(result.current.visible).toBe(true));
		expect(result.current.noProvidersLeft).toBe(true);
		expect(result.current.labels.noProvidersLeft).toBe("magpieHandover.noProvidersLeft");
	});

	it("没有删过旧配置时不弹", async () => {
		const { result } = renderModel();
		await waitFor(() => expect(noticesTaken).toBe(1));
		expect(result.current.visible).toBe(false);
	});

	it("复制官方插件名并短暂显示已复制,说明链接指向官方插件仓库", async () => {
		nextNotice = { defaultModelCleared: false, noProvidersLeft: false };
		const { result } = renderModel();
		await waitFor(() => expect(result.current.visible).toBe(true));

		await act(async () => {
			result.current.onCopyPluginName();
		});
		expect(clipboardWrites).toEqual([MAGPIE_PLUGIN_NAME]);
		expect(result.current.copied).toBe(true);

		// 弹窗不再有外链入口：曾经钉住的那个地址已经 404，加回来必须有可验证的目标。
		expect("onOpenGuide" in result.current).toBe(false);
	});

	it("从设置打开时是接入指南:不提移除,也没有默认模型提示", async () => {
		const { result, store } = renderModel();
		await waitFor(() => expect(noticesTaken).toBe(1));

		act(() => store.set(magpieHandoverDialogAtom, { reason: "guide" }));
		expect(result.current.visible).toBe(true);
		expect(result.current.defaultModelCleared).toBe(false);
		expect(result.current.noProvidersLeft).toBe(false);
		expect(result.current.labels.title).toBe("magpieHandover.guideTitle");
		expect(result.current.labels.description).toBe("magpieHandover.guideDescription");
	});
});
