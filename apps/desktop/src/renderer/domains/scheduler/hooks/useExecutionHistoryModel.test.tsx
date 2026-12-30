// @vitest-environment jsdom

import type { TaskExecutionRecord } from "@shared/store/atoms";
import { openSessionFnRef } from "@shared/store/atoms";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { createInstance } from "i18next";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { beforeEach, describe, expect, it, vi } from "vitest";
import automationZh from "../../../../shared/i18n/locales/zh/automation.json";
import { useExecutionHistoryModel } from "./useExecutionHistoryModel";

const i18n = createInstance();
await i18n.init({
	lng: "zh",
	resources: { zh: { automation: automationZh } },
	interpolation: { escapeValue: false },
});

function record(patch: Partial<TaskExecutionRecord>): TaskExecutionRecord {
	return {
		id: "record-1",
		taskId: "task-1",
		startedAt: 1,
		completedAt: 2,
		status: "skipped",
		prompt: "Run",
		responsePreview: "",
		...patch,
	};
}

function wrapperFor(store: ReturnType<typeof createStore>) {
	return function TestProvider({ children }: { children: ReactNode }): JSX.Element {
		return (
			<Provider store={store}>
				<I18nextProvider i18n={i18n}>{children}</I18nextProvider>
			</Provider>
		);
	};
}

beforeEach(() => {
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			scheduler: {
				getRecords: vi.fn(async () => [
					record({
						id: "skip",
						status: "skipped",
						reason: "precheck-failed",
						precheckOutput: "  no open issues\nline 2  ",
					}),
					record({
						id: "timeout",
						status: "failed",
						error: "运行条件命令超时（30 秒）",
						precheckOutput: "partial output",
					}),
					record({
						id: "missed",
						status: "missed",
						reason: "system-sleep",
						missedCount: 3,
						missedUntil: 1000,
					}),
					record({
						id: "success",
						status: "success",
						sessionPath: "/sessions/s1.jsonl",
						cwd: "/repo",
						responsePreview: "All done",
						durationMs: 2500,
					}),
				]),
				onTaskEvent: vi.fn(() => () => {}),
			},
		},
	});
	openSessionFnRef.current = null;
});

describe("useExecutionHistoryModel precheck preview", () => {
	it("shows the skip reason with the precheck output summary", async () => {
		const { result } = renderHook(() => useExecutionHistoryModel("task-1"), {
			wrapper: wrapperFor(createStore()),
		});

		await waitFor(() => expect(result.current.isLoading).toBe(false));
		expect(result.current.records.find((item) => item.id === "skip")?.preview).toBe(
			"运行条件未满足 · no open issues line 2",
		);
	});

	it("shows both the timeout error and the precheck output summary", async () => {
		const { result } = renderHook(() => useExecutionHistoryModel("task-1"), {
			wrapper: wrapperFor(createStore()),
		});

		await waitFor(() => expect(result.current.isLoading).toBe(false));
		expect(result.current.records.find((item) => item.id === "timeout")).toMatchObject({
			error: "运行条件命令超时（30 秒）",
			preview: "运行条件命令超时（30 秒） · partial output",
		});
	});

	it("opens detail state for skipped and missed records and opens session for normal records", async () => {
		const openedSessions: Array<{ cwd: string; sessionPath: string | undefined }> = [];
		openSessionFnRef.current = async (cwd, sessionPath) => {
			openedSessions.push({ cwd, sessionPath });
		};

		const { result } = renderHook(() => useExecutionHistoryModel("task-1"), {
			wrapper: wrapperFor(createStore()),
		});

		await waitFor(() => expect(result.current.isLoading).toBe(false));
		expect(result.current.selectedRecord).toBeNull();

		const skipItem = result.current.records.find((item) => item.id === "skip");
		expect(skipItem).toBeDefined();
		act(() => {
			if (skipItem) result.current.onOpenRecord(skipItem.record);
		});
		expect(openedSessions).toEqual([]);
		expect(result.current.selectedRecord).toMatchObject({
			id: "skip",
			status: "skipped",
			statusLabel: "已跳过",
			reasonLabel: "运行条件未满足",
			precheckOutput: "  no open issues\nline 2  ",
		});

		const missedItem = result.current.records.find((item) => item.id === "missed");
		act(() => {
			if (missedItem) result.current.onOpenRecord(missedItem.record);
		});
		expect(result.current.selectedRecord).toMatchObject({
			id: "missed",
			status: "missed",
			reasonLabel: "系统休眠",
		});
		expect(result.current.selectedRecord?.missedSummary).toContain("错过 3 次");

		act(() => {
			result.current.onCloseRecordDetail();
		});
		expect(result.current.selectedRecord).toBeNull();

		const successItem = result.current.records.find((item) => item.id === "success");
		act(() => {
			if (successItem) result.current.onOpenRecord(successItem.record);
		});
		expect(openedSessions).toEqual([{ cwd: "/repo", sessionPath: "/sessions/s1.jsonl" }]);
		expect(result.current.selectedRecord).toBeNull();
	});
});
