// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { AbilitiesModel, PluginAbility } from "../types";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@astravia-org/ui", () => ({
	Button: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => (
		<button type="button" onClick={onClick}>
			{children}
		</button>
	),
	Dialog: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
	DialogContent: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
	DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
	DialogFooter: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
	DialogHeader: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
	DialogTitle: ({ children }: { children?: ReactNode }) => <h1>{children}</h1>,
	Switch: () => <input type="checkbox" />,
}));

import { PluginInstallSetupDialog } from "./PluginInstallSetupDialog";

describe("PluginInstallSetupDialog", () => {
	it("shows that plugin permissions are not a security sandbox", () => {
		const applyPluginSetup = vi.fn();
		const item = {
			type: "plugin",
			enabled: false,
			busy: false,
			permissions: [],
			grantedPermissions: [],
			commands: ["node"],
			grantedCommands: [],
		} as unknown as PluginAbility;

		render(
			<PluginInstallSetupDialog
				item={item}
				model={{ applyPluginSetup } as unknown as AbilitiesModel}
				onClose={vi.fn()}
			/>,
		);

		expect(screen.getByText("plugin.trustNotice")).toBeTruthy();
		expect(screen.getByText("node")).toBeTruthy();
		fireEvent.click(screen.getByText("actions.confirm"));
		expect(applyPluginSetup).toHaveBeenCalledWith(item, {
			enabled: true,
			grantedPermissions: [],
			grantedCommands: ["node"],
		});
	});

	it("取消先在本卡里问一句，放弃按钮真的会关掉", () => {
		const onClose = vi.fn();
		const item = {
			type: "plugin",
			enabled: false,
			busy: false,
			permissions: [],
			grantedPermissions: [],
			commands: [],
			grantedCommands: [],
		} as unknown as PluginAbility;

		render(
			<PluginInstallSetupDialog
				item={item}
				model={{ applyPluginSetup: vi.fn() } as unknown as AbilitiesModel}
				onClose={onClose}
			/>,
		);

		// 首装默认启用 → 有未保存改动 → 取消先问。
		fireEvent.click(screen.getByText("actions.cancel"));
		expect(onClose).not.toHaveBeenCalled();
		expect(screen.getByText("plugin.setupDiscardTitle")).toBeTruthy();

		// 回到设置页继续配。
		fireEvent.click(screen.getByText("actions.cancel"));
		expect(screen.queryByText("plugin.setupDiscardTitle")).toBeNull();
		expect(screen.getByText("plugin.trustNotice")).toBeTruthy();

		// 再来一次，这次真的关掉。
		fireEvent.click(screen.getByText("actions.cancel"));
		fireEvent.click(screen.getByText("plugin.setupDiscardConfirm"));
		expect(onClose).toHaveBeenCalledOnce();
	});

	it("没有改动时取消直接关闭，不弹二次确认", () => {
		const onClose = vi.fn();
		const item = {
			type: "plugin",
			enabled: true,
			busy: false,
			permissions: [],
			grantedPermissions: [],
			commands: [],
			grantedCommands: [],
		} as unknown as PluginAbility;

		render(
			<PluginInstallSetupDialog
				item={item}
				model={{ applyPluginSetup: vi.fn() } as unknown as AbilitiesModel}
				onClose={onClose}
			/>,
		);

		fireEvent.click(screen.getByText("actions.cancel"));
		expect(onClose).toHaveBeenCalledOnce();
		expect(screen.queryByText("plugin.setupDiscardTitle")).toBeNull();
	});
});
