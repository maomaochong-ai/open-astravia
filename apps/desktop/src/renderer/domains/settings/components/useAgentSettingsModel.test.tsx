// @vitest-environment jsdom

import { initI18n } from "@shared/i18n";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useAgentSettingsModel } from "./useAgentSettingsModel";

initI18n();

/** 假配置存储：set 合并进 saved，断言最终落盘的内容。 */
function installVetta(config: Record<string, unknown>) {
	const saved: Record<string, unknown> = {};
	const set = async (patch: Record<string, unknown>) => {
		Object.assign(saved, patch);
	};
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			session: {
				getPersonas: async () => [],
				getPersonalization: async () => ({ personaId: "default", customPrompt: "" }),
			},
			config: { get: async () => config, set },
			appMonitor: { recordEvent: vi.fn() },
		},
	});
	return { saved };
}

describe("在输入框中引用 MCP", () => {
	it("缺省关闭，打开后写入顶层 inputMcpReferences 而不是 experimental", async () => {
		const { saved } = installVetta({});
		const { result } = renderHook(() => useAgentSettingsModel());
		await waitFor(() => expect(result.current.labels.inputMcpReferences).toBeTruthy());
		expect(result.current.inputMcpReferencesEnabled).toBe(false);

		act(() => result.current.actions.toggleInputMcpReferences(true));

		expect(result.current.inputMcpReferencesEnabled).toBe(true);
		expect(saved).toEqual({ inputMcpReferences: true });
	});

	it("读出已保存的开启状态", async () => {
		installVetta({ inputMcpReferences: true });
		const { result } = renderHook(() => useAgentSettingsModel());
		await waitFor(() => expect(result.current.inputMcpReferencesEnabled).toBe(true));
	});
});

describe("按需加载工具", () => {
	it("缺省开启；关掉后把 experimental.deferredTools 写进配置", async () => {
		const { saved } = installVetta({});
		const { result } = renderHook(() => useAgentSettingsModel());
		await waitFor(() => expect(result.current.labels.deferredTools).toBeTruthy());
		expect(result.current.deferredToolsEnabled).toBe(true);

		act(() => result.current.actions.toggleDeferredTools(false));

		expect(result.current.deferredToolsEnabled).toBe(false);
		expect(saved).toEqual({ experimental: { deferredTools: false } });
	});

	it("读出已保存的关闭状态（只认 false，缺省与 true 都算开）", async () => {
		installVetta({ experimental: { deferredTools: false } });
		const { result, unmount } = renderHook(() => useAgentSettingsModel());
		await waitFor(() => expect(result.current.deferredToolsEnabled).toBe(false));
		unmount();

		installVetta({ experimental: { agentSkills: true } });
		const second = renderHook(() => useAgentSettingsModel());
		await waitFor(() => expect(second.result.current.labels.deferredTools).toBeTruthy());
		expect(second.result.current.deferredToolsEnabled).toBe(true);
	});
});
