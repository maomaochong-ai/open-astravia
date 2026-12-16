// @vitest-environment jsdom
/**
 * 覆盖原侧边抽屉类 action approval 改为全窗口舞台后的关键用户流程：
 * - manage (`skills.install-from-market`)：编辑参数 → 确认提交 → 舞台卸载后页面可交互
 * - batch-tasks (`batch-tasks.project` loading 态、`batch-tasks.task` `resume-with-text`)：舞台展示、初值同步、提交与清理
 * - scheduler (`scheduler.create`)：舞台展示、拒绝与清理
 */
import type { DesktopActionApprovalApi, DesktopActionApprovalRequest, DesktopActionJsonValue } from "@preload/api";
import { enqueueActionApprovalAtom } from "@shared/store/action-approval-atoms";
import { batchProjectsAtom } from "@shared/store/atoms";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BatchTasksProjectApproval } from "./batch-tasks/BatchTasksProjectApproval";
import { BatchTasksTaskApproval } from "./batch-tasks/BatchTasksTaskApproval";
import { SkillsInstallFromMarketApproval } from "./manage/skills/SkillsInstallFromMarketApproval";
import { SchedulerCreateApproval } from "./scheduler/SchedulerCreateApproval";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@domains/scheduler/hooks/useAutomationDraftDefaults", () => ({
	useAutomationDraftDefaults: () => ({ defaultCwd: "/tmp/work", defaultModel: undefined }),
}));

vi.mock("./scheduler/SchedulerApprovalFields", () => ({
	canSubmitSchedulerApproval: () => true,
	toSchedulerApprovalJsonData: (data: unknown) => data,
	SchedulerApprovalFields: () => <div>scheduler-fields-body</div>,
}));

interface RecordedResponse {
	approvalId: string;
	approved: boolean;
	input?: DesktopActionJsonValue;
}

function makeRequest(
	overrides: Partial<DesktopActionApprovalRequest> &
		Pick<DesktopActionApprovalRequest, "approvalId" | "actionId" | "approvalPresentation" | "input">,
): DesktopActionApprovalRequest {
	return {
		permission: "manage.write",
		title: "确认操作",
		summary: "请确认操作",
		expiresAt: Date.now() + 60_000,
		...overrides,
	};
}

function ManagePageHarness(): JSX.Element {
	const [clicks, setClicks] = useState(0);
	return (
		<>
			<button type="button" onClick={() => setClicks((count) => count + 1)}>
				页面按钮:{clicks}
			</button>
			<SkillsInstallFromMarketApproval />
		</>
	);
}

describe("原侧边抽屉 action 授权统一改为舞台", () => {
	let responses: RecordedResponse[] = [];

	beforeEach(() => {
		responses = [];
		document.body.style.pointerEvents = "";
		document.body.removeAttribute("data-scroll-locked");
		const actionApproval: Pick<DesktopActionApprovalApi, "respond"> = {
			respond: async (approvalId, approved, input) => {
				responses.push({ approvalId, approved, input });
				return true;
			},
		};
		(window as unknown as { astravia: unknown }).astravia = {
			actionApproval,
			batchTasks: { getProjects: () => new Promise(() => undefined) },
		};
	});

	afterEach(() => {
		cleanup();
		document.body.style.pointerEvents = "";
		document.body.removeAttribute("data-scroll-locked");
	});

	it("manage 授权（skills.install-from-market）以舞台弹出，确认后页面继续可交互", async () => {
		const store = createStore();

		render(
			<Provider store={store}>
				<ManagePageHarness />
			</Provider>,
		);

		store.set(
			enqueueActionApprovalAtom,
			makeRequest({
				approvalId: "skill-1",
				actionId: "skills.manage",
				approvalPresentation: "skills.install-from-market",
				input: { operation: "install-from-market", type: "skill", slug: "code-review" },
			}),
		);

		const dialog = await screen.findByRole("dialog");
		expect(dialog.getAttribute("data-slot")).toBe("dialog-stage");
		expect(document.querySelector('[data-slot="drawer-content"]')).toBeNull();

		const slugInput = screen.getByLabelText("manageApproval.fields.abilitySlug");
		await userEvent.clear(slugInput);
		await userEvent.type(slugInput, "docs-writer");

		fireEvent.click(screen.getByRole("button", { name: "manageApproval.skills.ops.install-from-market.confirm" }));

		await waitFor(() => {
			expect(screen.queryByRole("dialog")).toBeNull();
		});

		expect(responses).toEqual([
			{
				approvalId: "skill-1",
				approved: true,
				input: {
					operation: "install-from-market",
					type: "skill",
					slug: "docs-writer",
					approvalUi: "skills.install-from-market",
				},
			},
		]);

		expect(document.body.style.pointerEvents).not.toBe("none");
		await userEvent.click(screen.getByRole("button", { name: "页面按钮:0" }));
		expect(screen.getByRole("button", { name: "页面按钮:1" })).toBeTruthy();
	});

	it("batch-tasks 项目更新加载态以舞台弹出而非抽屉", async () => {
		const store = createStore();
		store.set(batchProjectsAtom, []);

		render(
			<Provider store={store}>
				<BatchTasksProjectApproval />
			</Provider>,
		);

		store.set(
			enqueueActionApprovalAtom,
			makeRequest({
				approvalId: "batch-proj-1",
				actionId: "batch-tasks.project",
				approvalPresentation: "batch-tasks.project",
				input: { operation: "update", projectId: "proj-1", data: { name: "新名称" } },
			}),
		);

		const dialog = await screen.findByRole("dialog");
		expect(dialog.getAttribute("data-slot")).toBe("dialog-stage");
		expect(document.querySelector('[data-slot="drawer-content"]')).toBeNull();
		expect(dialog.textContent).toContain("batchTasksApproval.projectLoading");
	});

	it("batch-tasks 任务追问恢复以舞台弹出，且以请求传入的 text 为初值", async () => {
		const store = createStore();
		store.set(batchProjectsAtom, []);

		render(
			<Provider store={store}>
				<BatchTasksTaskApproval />
			</Provider>,
		);

		store.set(
			enqueueActionApprovalAtom,
			makeRequest({
				approvalId: "batch-task-1",
				actionId: "batch-tasks.task",
				approvalPresentation: "batch-tasks.task",
				input: {
					operation: "resume-with-text",
					projectId: "proj-1",
					taskId: "task-1",
					text: "请补全单元测试后继续",
				},
			}),
		);

		const dialog = await screen.findByRole("dialog");
		expect(dialog.getAttribute("data-slot")).toBe("dialog-stage");
		expect(document.querySelector('[data-slot="drawer-content"]')).toBeNull();

		const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
		expect(textarea.value).toBe("请补全单元测试后继续");

		fireEvent.click(screen.getByRole("button", { name: "batchTasksApproval.confirmAction" }));

		await waitFor(() => {
			expect(screen.queryByRole("dialog")).toBeNull();
		});

		expect(responses).toEqual([
			{
				approvalId: "batch-task-1",
				approved: true,
				input: {
					operation: "resume-with-text",
					projectId: "proj-1",
					taskId: "task-1",
					text: "请补全单元测试后继续",
				},
			},
		]);
		expect(document.body.style.pointerEvents).not.toBe("none");
	});

	it("定时任务创建授权以舞台弹出，拒绝后正确关闭且不锁页面", async () => {
		const store = createStore();

		render(
			<Provider store={store}>
				<SchedulerCreateApproval />
			</Provider>,
		);

		store.set(
			enqueueActionApprovalAtom,
			makeRequest({
				approvalId: "sched-1",
				actionId: "scheduler.manage",
				approvalPresentation: "scheduler.create",
				input: { operation: "create", data: { name: "每日巡检", prompt: "检查日志" } },
			}),
		);

		const dialog = await screen.findByRole("dialog");
		expect(dialog.getAttribute("data-slot")).toBe("dialog-stage");
		expect(document.querySelector('[data-slot="drawer-content"]')).toBeNull();
		expect(screen.getByText("scheduler-fields-body")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: /^actionApproval\.reject/ }));

		await waitFor(() => {
			expect(screen.queryByRole("dialog")).toBeNull();
		});

		expect(responses).toEqual([
			{
				approvalId: "sched-1",
				approved: false,
				input: undefined,
			},
		]);
		expect(document.body.style.pointerEvents).not.toBe("none");
	});
});
