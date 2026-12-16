// @vitest-environment jsdom
/**
 * 外观审批舞台回归测试：
 * - appearance.theme 的 theme-change / picker / generic 三种 approvalUi 均走同一套居中舞台，不落回普通弹窗或抽屉
 * - 保留倒计时、拒绝、错误提示、不能确认状态，且背景点击与 Esc 不关闭
 * - 每次请求以传入的 mode/themeId 为初值，确认后卸载不残留 body pointer-events 锁
 */
import type { DesktopActionApprovalApi, DesktopActionApprovalRequest, DesktopActionJsonValue } from "@preload/api";
import { enqueueActionApprovalAtom, failActionApprovalResponseAtom } from "@shared/store/action-approval-atoms";
import { cursorStyleAtom, themeModeAtom, themeNameAtom } from "@shared/store/atoms";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GenericActionApproval } from "../GenericActionApproval";
import { ThemeChangeApproval } from "./ThemeChangeApproval";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

interface RecordedResponse {
	approvalId: string;
	approved: boolean;
	input?: DesktopActionJsonValue;
}

function makeRequest(
	overrides: Partial<DesktopActionApprovalRequest> & Pick<DesktopActionApprovalRequest, "approvalId" | "input">,
): DesktopActionApprovalRequest {
	return {
		actionId: "appearance.theme",
		permission: "appearance.write",
		approvalPresentation: "appearance.theme-change",
		title: "确认外观变更",
		summary: "切换外观主题",
		expiresAt: Date.now() + 60_000,
		...overrides,
	};
}

function RootApprovalHarness(): JSX.Element {
	const [clicks, setClicks] = useState(0);
	return (
		<>
			<button type="button" onClick={() => setClicks((count) => count + 1)}>
				设置页按钮:{clicks}
			</button>
			<GenericActionApproval />
			<ThemeChangeApproval />
		</>
	);
}

describe("外观授权统一舞台", () => {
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
		(window as unknown as { astravia: { actionApproval: Pick<DesktopActionApprovalApi, "respond"> } }).astravia = {
			actionApproval,
		};
	});

	afterEach(() => {
		cleanup();
		document.body.style.pointerEvents = "";
		document.body.removeAttribute("data-scroll-locked");
	});

	it("appearance.theme-change 以舞台弹出、以传入 themeId 为初值，确认后卸载不锁页面点击", async () => {
		const store = createStore();
		store.set(themeModeAtom, "dark");
		store.set(themeNameAtom, "default");

		render(
			<Provider store={store}>
				<RootApprovalHarness />
			</Provider>,
		);

		store.set(
			enqueueActionApprovalAtom,
			makeRequest({
				approvalId: "theme-req-1",
				input: { type: "set", themeId: "ocean" },
			}),
		);

		const dialogs = await screen.findAllByRole("dialog");
		expect(dialogs).toHaveLength(1);
		expect(dialogs[0]?.getAttribute("data-slot")).toBe("dialog-stage");
		expect(document.querySelector('[data-slot="drawer-content"]')).toBeNull();
		expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();

		// 背景点击与 Esc 不会关闭舞台也不会提交拒绝
		fireEvent.click(dialogs[0]?.querySelector('button[aria-hidden="true"]') as HTMLButtonElement);
		await userEvent.keyboard("{Escape}");
		expect(screen.getByRole("dialog")).toBeTruthy();
		expect(responses).toEqual([]);

		// 点击确认后回传的是请求中指定的 ocean，而不是常驻挂载时的 default
		fireEvent.click(screen.getByRole("button", { name: "appearanceApproval.confirmChange" }));

		await waitFor(() => {
			expect(screen.queryByRole("dialog")).toBeNull();
		});

		expect(responses).toEqual([
			{
				approvalId: "theme-req-1",
				approved: true,
				input: {
					type: "set",
					mode: "dark",
					themeId: "ocean",
					cursorStyle: "default",
					approvalUi: "appearance.theme-change",
				},
			},
		]);

		expect(document.body.style.pointerEvents).not.toBe("none");
		expect(document.body.getAttribute("data-scroll-locked")).toBeNull();

		await userEvent.click(screen.getByRole("button", { name: "设置页按钮:0" }));
		expect(screen.getByRole("button", { name: "设置页按钮:1" })).toBeTruthy();
	});

	it("appearance.picker 由同一舞台承接，支持以传入参数为初值并改选后确认", async () => {
		const store = createStore();
		store.set(themeModeAtom, "dark");
		store.set(themeNameAtom, "default");
		store.set(cursorStyleAtom, "default");

		render(
			<Provider store={store}>
				<RootApprovalHarness />
			</Provider>,
		);

		store.set(
			enqueueActionApprovalAtom,
			makeRequest({
				approvalId: "picker-req-1",
				approvalPresentation: "appearance.picker",
				input: { type: "set", mode: "light", themeId: "forest", approvalUi: "appearance.picker" },
			}),
		);

		const dialogs = await screen.findAllByRole("dialog");
		expect(dialogs).toHaveLength(1);
		expect(dialogs[0]?.getAttribute("data-slot")).toBe("dialog-stage");
		expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: /themeSystem/ }));
		const stoatCursor = screen.getByRole("button", { name: /cursorStoatTitle/ });
		fireEvent.click(stoatCursor);
		fireEvent.click(screen.getByRole("button", { name: "appearanceApproval.apply" }));

		await waitFor(() => {
			expect(screen.queryByRole("dialog")).toBeNull();
		});

		expect(responses).toEqual([
			{
				approvalId: "picker-req-1",
				approved: true,
				input: {
					type: "set",
					mode: "auto",
					themeId: "forest",
					cursorStyle: "stoat",
					approvalUi: "appearance.picker",
				},
			},
		]);
	});

	it("appearance.theme 传 generic 时同样由舞台渲染，不弹普通弹窗", async () => {
		const store = createStore();
		store.set(themeModeAtom, "dark");
		store.set(themeNameAtom, "default");

		render(
			<Provider store={store}>
				<RootApprovalHarness />
			</Provider>,
		);

		store.set(
			enqueueActionApprovalAtom,
			makeRequest({
				approvalId: "generic-theme-req-1",
				approvalPresentation: "generic",
				input: { type: "set", themeId: "ocean", approvalUi: "generic" },
			}),
		);

		const dialogs = await screen.findAllByRole("dialog");
		expect(dialogs).toHaveLength(1);
		expect(dialogs[0]?.getAttribute("data-slot")).toBe("dialog-stage");
		expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "appearanceApproval.confirmChange" }));

		await waitFor(() => {
			expect(screen.queryByRole("dialog")).toBeNull();
		});

		expect(responses).toEqual([
			{
				approvalId: "generic-theme-req-1",
				approved: true,
				input: {
					type: "set",
					mode: "dark",
					themeId: "ocean",
					cursorStyle: "default",
					approvalUi: "generic",
				},
			},
		]);
	});

	it("无效请求不能确认，保留倒计时、错误提示与拒绝能力；其他 action 的 generic 仍走通用弹窗", async () => {
		const store = createStore();

		render(
			<Provider store={store}>
				<RootApprovalHarness />
			</Provider>,
		);

		store.set(
			enqueueActionApprovalAtom,
			makeRequest({
				approvalId: "invalid-req-1",
				approvalPresentation: "appearance.theme-change",
				input: { type: "broken" },
			}),
		);

		const dialog = await screen.findByRole("dialog");
		expect(dialog.getAttribute("data-slot")).toBe("dialog-stage");
		expect(screen.getByRole("button", { name: "appearanceApproval.confirmChange" })).toHaveProperty("disabled", true);

		store.set(failActionApprovalResponseAtom, { approvalId: "invalid-req-1", error: "提交失败" });
		expect(await screen.findByRole("alert")).toHaveProperty("textContent", "提交失败");

		const rejectButton = screen.getByRole("button", { name: /actionApproval\.reject/ });
		expect(rejectButton.textContent).toMatch(/\d+:\d{2}|\d+s/);
		fireEvent.click(rejectButton);

		await waitFor(() => {
			expect(screen.queryByRole("dialog")).toBeNull();
		});
		expect(responses).toEqual([{ approvalId: "invalid-req-1", approved: false, input: undefined }]);

		// 非 appearance.theme 的 generic 请求仍由 GenericActionApproval 渲染
		store.set(
			enqueueActionApprovalAtom,
			makeRequest({
				approvalId: "other-generic-1",
				actionId: "custom.action",
				approvalPresentation: "generic",
				input: { foo: "bar" },
			}),
		);

		const genericDialog = await screen.findByRole("dialog");
		expect(genericDialog.getAttribute("data-slot")).toBe("dialog-content");
	});
});
