// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ActionApprovalStage } from "./ActionApprovalStage";
import { BatchTasksApprovalFrameView } from "./BatchTasksApprovalFrameView";
import { ManageActionApprovalFrameView } from "./ManageActionApprovalFrameView";
import { SchedulerEditApprovalDrawerView } from "./SchedulerEditApprovalDrawerView";
import { ThemeChangeApprovalView } from "./ThemeChangeApprovalView";

describe("ActionApprovalStage and migrated drawer approval views", () => {
	let root: Root;
	let host: HTMLDivElement;

	const stage = () => document.querySelector<HTMLElement>('[data-slot="dialog-stage"]');
	const drawer = () => document.querySelector<HTMLElement>('[data-slot="drawer-content"]');
	const buttonByText = (text: string) =>
		[...document.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
			button.textContent?.includes(text),
		) ?? null;

	beforeEach(() => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		document.body.style.pointerEvents = "";
		document.body.removeAttribute("data-scroll-locked");
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
	});

	afterEach(() => {
		act(() => root.unmount());
		host.remove();
		document.body.style.pointerEvents = "";
		document.body.removeAttribute("data-scroll-locked");
	});

	it("renders stage layout, keeps backdrop/Escape non-dismissible, and leaves body unlocked on unmount", () => {
		const events: string[] = [];

		act(() =>
			root.render(
				<ActionApprovalStage
					title="确认外观变更"
					summary="切换为海洋主题"
					icon="icon-[solar--palette-linear]"
					badge="外观"
					labels={{
						confirm: "确认修改",
						reject: "拒绝",
						responding: "提交中…",
						permission: "此操作需要你明确确认",
					}}
					responding={false}
					countdown="59s"
					error="保存失败"
					onConfirm={() => events.push("confirm")}
					onReject={() => events.push("reject")}
				>
					<div>主题预览区</div>
				</ActionApprovalStage>,
			),
		);

		expect(stage()).not.toBeNull();
		expect(drawer()).toBeNull();
		expect(stage()?.textContent).toContain("主题预览区");
		expect(stage()?.textContent).toContain("确认外观变更");
		expect(stage()?.textContent).toContain("切换为海洋主题");
		expect(stage()?.textContent).toContain("此操作需要你明确确认");
		expect(document.querySelector('[role="alert"]')?.textContent).toBe("保存失败");

		const confirmBtn = buttonByText("确认修改");
		const rejectBtn = buttonByText("拒绝");
		expect(confirmBtn?.getAttribute("data-variant")).toBe("primary");
		expect(rejectBtn?.textContent).toContain("59s");

		// Backdrop click and Escape must not dismiss or reject the stage
		act(() => {
			stage()?.querySelector<HTMLButtonElement>('button[aria-hidden="true"]')?.click();
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		});
		expect(stage()).not.toBeNull();
		expect(events).toEqual([]);

		act(() => confirmBtn?.click());
		act(() => rejectBtn?.click());
		expect(events).toEqual(["confirm", "reject"]);

		// Unmount simulating approval completion must leave body interactive
		act(() => root.render(null));
		expect(stage()).toBeNull();
		expect(document.body.style.pointerEvents).not.toBe("none");
		expect(document.body.getAttribute("data-scroll-locked")).toBeNull();
	});

	it("renders ThemeChangeApprovalView as a stage with picker or raw fallback and cleans up on unmount", () => {
		const events: string[] = [];

		act(() =>
			root.render(
				<ThemeChangeApprovalView
					title="确认外观变更"
					summary="调整主题配色"
					canConfirm
					countdown="30s"
					error={null}
					hasInput
					picker={<div>配色选择器</div>}
					rawInput={{ type: "set" }}
					responding={false}
					labels={{
						confirm: "应用",
						reject: "拒绝",
						responding: "应用中",
						permission: "需要确认",
					}}
					onConfirm={() => events.push("confirm")}
					onReject={() => events.push("reject")}
				/>,
			),
		);

		expect(stage()).not.toBeNull();
		expect(drawer()).toBeNull();
		expect(stage()?.textContent).toContain("配色选择器");
		expect(document.querySelector('[data-theme-surface="root.approval.appearance.panel"]')).not.toBeNull();

		act(() => buttonByText("应用")?.click());
		expect(events).toEqual(["confirm"]);

		act(() =>
			root.render(
				<ThemeChangeApprovalView
					title="确认外观变更"
					summary="调整主题配色"
					canConfirm={false}
					countdown="29s"
					error="参数无效"
					hasInput={false}
					picker={<div>配色选择器</div>}
					rawInput={{ type: "unknown" }}
					responding={false}
					labels={{
						confirm: "应用",
						reject: "拒绝",
						responding: "应用中",
						permission: "需要确认",
					}}
					onConfirm={() => events.push("confirm")}
					onReject={() => events.push("reject")}
				/>,
			),
		);
		expect(buttonByText("应用")?.disabled).toBe(true);
		expect(stage()?.textContent).toContain('"unknown"');
		expect(document.querySelector('[role="alert"]')?.textContent).toBe("参数无效");

		act(() => root.render(null));
		expect(document.body.style.pointerEvents).not.toBe("none");
	});

	it("renders ManageActionApprovalFrameView as stage for drawer/stage presentation and dialog for dialog presentation", () => {
		const baseProps = {
			title: "配置模型提供商",
			summary: "新增或更新模型提供商配置",
			icon: "icon-[mdi--server-plus-outline]",
			badge: "配置",
			labels: {
				confirm: "确认保存",
				reject: "拒绝",
				responding: "处理中",
				permission: "需要确认",
			},
			responding: false,
			countdown: "45s",
			onReject: () => undefined,
			onApprove: () => undefined,
		};

		act(() =>
			root.render(
				<ManageActionApprovalFrameView {...baseProps} presentation="drawer">
					<div>表单字段</div>
				</ManageActionApprovalFrameView>,
			),
		);
		expect(stage()).not.toBeNull();
		expect(drawer()).toBeNull();
		expect(document.querySelector('[data-theme-surface="root.approval.manage.panel"]')).not.toBeNull();

		act(() =>
			root.render(
				<ManageActionApprovalFrameView {...baseProps} presentation="dialog" destructive>
					<div>删除确认</div>
				</ManageActionApprovalFrameView>,
			),
		);
		expect(stage()).toBeNull();
		expect(document.querySelector('[data-slot="dialog-content"]')).not.toBeNull();
	});

	it("renders BatchTasksApprovalFrameView as stage for drawer presentation and dialog for dialog presentation", () => {
		const baseProps = {
			title: "更新批处理项目",
			summary: "修改批处理项目配置",
			icon: "icon-[mdi--folder-cog-outline]",
			badge: "更新",
			labels: {
				confirm: "确认更新",
				reject: "拒绝",
				responding: "处理中",
				permission: "需要确认",
			},
			responding: false,
			countdown: "20s",
			onReject: () => undefined,
			onApprove: () => undefined,
		};

		act(() =>
			root.render(
				<BatchTasksApprovalFrameView {...baseProps} presentation="drawer">
					<div>批处理表单</div>
				</BatchTasksApprovalFrameView>,
			),
		);
		expect(stage()).not.toBeNull();
		expect(drawer()).toBeNull();
		expect(document.querySelector('[data-theme-surface="root.approval.batchTasks.panel"]')).not.toBeNull();

		act(() =>
			root.render(
				<BatchTasksApprovalFrameView {...baseProps} presentation="dialog" destructive>
					<div>删除项目</div>
				</BatchTasksApprovalFrameView>,
			),
		);
		expect(stage()).toBeNull();
		expect(document.querySelector('[data-slot="dialog-content"]')).not.toBeNull();
	});

	it("renders SchedulerEditApprovalDrawerView as stage in both ready and loading states", () => {
		const events: string[] = [];
		const labels = {
			reject: "拒绝",
			submit: "确认创建",
			submitting: "创建中",
			taskId: "任务 ID",
			permission: "需要确认",
		};

		act(() =>
			root.render(
				<SchedulerEditApprovalDrawerView
					title="编辑定时任务"
					description="确认定时任务配置"
					loadingMessage="正在加载当前任务…"
					responding={false}
					countdown="50s"
					labels={labels}
					canSubmit={false}
					onReject={() => events.push("reject")}
				/>,
			),
		);

		expect(stage()).not.toBeNull();
		expect(drawer()).toBeNull();
		expect(stage()?.textContent).toContain("正在加载当前任务…");
		expect(buttonByText("确认创建")).toBeNull();
		expect(buttonByText("拒绝")).not.toBeNull();

		act(() =>
			root.render(
				<SchedulerEditApprovalDrawerView
					title="编辑定时任务"
					description="确认定时任务配置"
					taskId="task-42"
					responding={false}
					countdown="50s"
					labels={labels}
					canSubmit
					onReject={() => events.push("reject")}
					onSubmit={() => events.push("submit")}
					fields={<div>任务表单</div>}
				/>,
			),
		);

		expect(stage()?.textContent).toContain("task-42");
		expect(stage()?.textContent).toContain("任务表单");
		act(() => buttonByText("确认创建")?.click());
		expect(events).toEqual(["submit"]);

		act(() => root.render(null));
		expect(document.body.style.pointerEvents).not.toBe("none");
	});
});
