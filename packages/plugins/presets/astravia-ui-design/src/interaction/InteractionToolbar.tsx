import { useTranslation } from "@astravia-org/plugin-sdk";
import {
	ButtonGroup,
	ButtonGroupItem,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuTrigger,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@astravia-org/ui";
import { type JSX, type ReactNode, useEffect, useState } from "react";
import type { InteractionMode } from "../astravia-design/interaction-mode";
import { PluginScope } from "../plugin-portal";
import { type DeviceChoice } from "./device-choice";
import { DevicePopover } from "./DevicePopover";

interface InteractionToolbarProps {
	path: string;
	canBack: boolean;
	canForward: boolean;
	frames: readonly { id: string; title: string }[];
	currentFrameId: string | null;
	mode: InteractionMode;
	/** 设备 / 浏览器打开只留图标（面板偏窄）。 */
	iconOnly: boolean;
	/** 路由胶囊整组收起（面板很窄）。 */
	hideRoute: boolean;
	/** 当前生效的设备预设（与画布尺寸面板同源）；null = 跟随设计稿。 */
	device: DeviceChoice | null;
	onPickDevice(choice: DeviceChoice | null): void;
	onBack(): void;
	onForward(): void;
	onReload(): void;
	onHome(): void;
	onPickFrame(frameId: string): void;
	onOpenExternal(): void;
}

/** 设备类型图标：当前是哪一类就画哪一类。 */
const modeIcons: Record<InteractionMode, JSX.Element> = {
	mobile: (
		<>
			<rect x="7" y="2.5" width="10" height="19" rx="2.5" />
			<path d="M11 18.5h2" strokeLinecap="round" />
		</>
	),
	desktop: (
		<>
			<rect x="3" y="4" width="18" height="12" rx="2" />
			<path d="M9 20h6M12 16v4" strokeLinecap="round" />
		</>
	),
	other: (
		<>
			<rect x="4" y="4" width="16" height="16" rx="3" />
			<path d="M9 9h6v6H9z" strokeLinejoin="round" />
		</>
	),
};

const icons = {
	back: <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
	forward: <path d="M9 18l6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />,
	reload: <path d="M20 11a8 8 0 10-2.3 5.7M20 5v6h-6" strokeLinecap="round" strokeLinejoin="round" />,
	home: <path d="M4 11l8-7 8 7v8a1 1 0 01-1 1h-4v-6h-6v6H5a1 1 0 01-1-1v-8z" strokeLinecap="round" strokeLinejoin="round" />,
	external: (
		<>
			<path d="M14 4h6v6" strokeLinecap="round" strokeLinejoin="round" />
			<path d="M20 4l-9 9" strokeLinecap="round" />
			<path d="M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5" strokeLinecap="round" strokeLinejoin="round" />
		</>
	),
};

function SvgIcon({ children }: { children: ReactNode }): JSX.Element {
	return (
		<svg viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
			{children}
		</svg>
	);
}

/** 交互模式顶部的导航条：前进后退刷新、当前路径、跳页面、设备。纯展示，状态归 InteractionView。 */
export function InteractionToolbar({
	path,
	canBack,
	canForward,
	frames,
	currentFrameId,
	mode,
	iconOnly,
	hideRoute,
	device,
	onPickDevice,
	onBack,
	onForward,
	onReload,
	onHome,
	onPickFrame,
	onOpenExternal,
}: InteractionToolbarProps) {
	const { t } = useTranslation();
	const [deviceOpen, setDeviceOpen] = useState(false);

	// 点进设计页的 iframe 不会有宿主的 pointerdown，但宿主窗口会失焦；此时收起设备菜单。
	useEffect(() => {
		if (!deviceOpen) return;
		const onBlur = (): void => setDeviceOpen(false);
		window.addEventListener("blur", onBlur);
		return () => window.removeEventListener("blur", onBlur);
	}, [deviceOpen]);

	return (
		<>
			{hideRoute ? null : (
				<ButtonGroup variant="glass" className="min-w-0 shrink">
					<ButtonGroupItem
						title={t("interaction.back")}
						aria-label={t("interaction.back")}
						icon={<SvgIcon>{icons.back}</SvgIcon>}
						disabled={!canBack}
						onClick={onBack}
					/>
					<ButtonGroupItem
						title={t("interaction.forward")}
						aria-label={t("interaction.forward")}
						icon={<SvgIcon>{icons.forward}</SvgIcon>}
						disabled={!canForward}
						onClick={onForward}
					/>
					<ButtonGroupItem
						title={t("interaction.reload")}
						aria-label={t("interaction.reload")}
						icon={<SvgIcon>{icons.reload}</SvgIcon>}
						onClick={onReload}
					/>
					<ButtonGroupItem
						title={t("interaction.home")}
						aria-label={t("interaction.home")}
						icon={<SvgIcon>{icons.home}</SvgIcon>}
						onClick={onHome}
					/>
					<span
						className="flex h-7 min-w-0 max-w-40 shrink items-center px-2.5 text-xs font-normal text-foreground"
						title={path}
					>
						<span className="truncate">{path}</span>
					</span>
					<Select
						value={currentFrameId ?? undefined}
						onValueChange={(value) => value && onPickFrame(value)}
					>
						<SelectTrigger
							size="sm"
							title={t("interaction.pages")}
							aria-label={t("interaction.pages")}
							className="h-7 min-w-0 max-w-36 rounded-md bg-transparent px-2 text-xs font-normal text-foreground hover:bg-accent data-[state=open]:bg-accent"
						>
							<SelectValue placeholder={t("interaction.pages")} />
						</SelectTrigger>
						<SelectContent className="max-h-80" onCloseAutoFocus={(event) => event.preventDefault()}>
							<PluginScope>
								{frames.map((frame) => (
									<SelectItem key={frame.id} value={frame.id}>
										{frame.title}
									</SelectItem>
								))}
							</PluginScope>
						</SelectContent>
					</Select>
				</ButtonGroup>
			)}
			<ButtonGroup variant="glass" className="ml-auto shrink-0">
				<DropdownMenu open={deviceOpen} onOpenChange={setDeviceOpen} modal={false}>
					<DropdownMenuTrigger asChild>
						<ButtonGroupItem
							title={`${t("interaction.deviceMenu")}：${t(`interaction.mode.${mode}`)}`}
							aria-label={t("interaction.switchDevice")}
							active={deviceOpen}
							icon={<SvgIcon>{modeIcons[mode]}</SvgIcon>}
							label={iconOnly ? undefined : t("interaction.switchDevice")}
						/>
					</DropdownMenuTrigger>
					<DropdownMenuContent
						align="end"
						side="bottom"
						className="w-64 p-1.5"
						onCloseAutoFocus={(event) => event.preventDefault()}
					>
						<DevicePopover mode={mode} device={device} onPickDevice={onPickDevice} />
					</DropdownMenuContent>
				</DropdownMenu>
				<ButtonGroupItem
					title={t("interaction.openExternal")}
					aria-label={t("interaction.openExternal.short")}
					icon={<SvgIcon>{icons.external}</SvgIcon>}
					label={iconOnly ? undefined : t("interaction.openExternal.short")}
					onClick={onOpenExternal}
				/>
			</ButtonGroup>
		</>
	);
}
