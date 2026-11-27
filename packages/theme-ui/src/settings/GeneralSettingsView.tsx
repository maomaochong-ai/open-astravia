import type { JSX, ReactNode } from "react";
import { Button, Switch } from "@astravia-org/ui";
import { MotionSelect } from "./MotionSelect";
import { SettingRow, SettingSection, type SettingSectionMeta } from "./SettingChrome";
import { NotificationSettingsView, type NotificationSettingsViewProps } from "./NotificationSettingsView";

export interface GeneralSettingsViewLabels {
	readonly title: string;
	readonly sections: {
		readonly basics: string;
		readonly app: string;
		readonly developer: string;
	};
	readonly workspaceTitle: string;
	readonly workspaceDescription: string;
	readonly sandboxTitle: string;
	readonly sandboxDescription: string;
	readonly debugMode: string;
	readonly debugModeDescription: string;
	readonly exportDiagnostics: string;
	readonly exportDiagnosticsDescription: string;
	readonly startAppGuide: string;
	readonly startAppGuideDescription: string;
	readonly startAppGuideAction: string;
	/** App updates row title, e.g. "当前版本". */
	readonly appVersion: string;
	readonly fullAccess: string;
	readonly useSandbox: string;
	readonly export: string;
	readonly exporting: string;
	readonly reset: string;
}

export interface GeneralSettingsViewProps {
	readonly labels: GeneralSettingsViewLabels;
	readonly sections: {
		readonly basics: SettingSectionMeta;
		readonly notifications: SettingSectionMeta;
		readonly app: SettingSectionMeta;
		readonly developer: SettingSectionMeta;
	};
	readonly workspacePath: string;
	readonly onSelectWorkspace: () => void;
	readonly onResetWorkspace: () => void;
	/** 与 App 引导同构：description + 右侧 action；有更新时 detail 挂在行下。 */
	readonly updatesDescription: string;
	readonly updatesAction: ReactNode;
	/** 更新详情卡片（版本号 + 下载/重启 + 更新内容预览）；不传则不渲染，更新内容由对话框承载。 */
	readonly updatesDetail?: ReactNode;
	readonly executionMode: string;
	readonly onExecutionModeChange: (mode: string) => void;
	readonly sandboxUnavailableReason: string | null;
	readonly notifications: Omit<NotificationSettingsViewProps, "section">;
	readonly debugMode: boolean;
	readonly onDebugChange: (checked: boolean) => void;
	/** 导出进行中：入口留作可选项，阶段展示已交给引导弹窗。 */
	readonly exportingDiagnostics?: boolean;
	readonly onExportDiagnostics: () => void;
	readonly onStartAppGuide: () => void;
	/** 网络代理区块，由宿主注入（需要读 models.json 的服务商列表）。 */
	readonly networkSection?: ReactNode;
}

/**
 * Settings general page layout. Host chrome uses `@astravia-org/ui` primitives (not desktop components/ui).
 * UpdateChecker stays host-injected (desktop-connected).
 *
 * Grouped into 3 sections to reduce one-setting-per-card scatter:
 * - basics: workspace, sandbox, notifications
 * - network: 应用代理（宿主注入）
 * - app: updates, setup guide
 * - developer: debug mode, diagnostics export
 */
export function GeneralSettingsView({
	labels,
	sections,
	workspacePath,
	onSelectWorkspace,
	onResetWorkspace,
	updatesDescription,
	updatesAction,
	updatesDetail,
	executionMode,
	onExecutionModeChange,
	sandboxUnavailableReason,
	notifications,
	debugMode,
	onDebugChange,
	exportingDiagnostics = false,
	onExportDiagnostics,
	onStartAppGuide,
	networkSection,
}: GeneralSettingsViewProps): JSX.Element {
	return (
		<div className="mx-auto w-full max-w-[680px] px-8 pt-2 pb-4">
			<h1 className="mb-6 text-[20px] font-bold text-foreground">{labels.title}</h1>

			<SettingSection title={labels.sections.basics} section={sections.basics}>
				<SettingRow title={labels.workspaceTitle} description={labels.workspaceDescription}>
					<div className="flex items-center gap-2">
						<button
							type="button"
							onClick={onSelectWorkspace}
							className="flex items-center gap-2 rounded-lg border border-input bg-secondary px-3 py-1.5 text-[12px] text-foreground transition-colors hover:bg-accent"
						>
							<span className="icon-[mdi--folder-outline] h-3.5 w-3.5 shrink-0 text-muted-foreground" />
							<span className="max-w-[180px] truncate">{workspacePath}</span>
							<span className="icon-[mdi--chevron-down] h-3.5 w-3.5 shrink-0 text-muted-foreground" />
						</button>
						<button
							type="button"
							onClick={onResetWorkspace}
							className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
							title={labels.reset}
						>
							<span className="icon-[mdi--restore] h-3.5 w-3.5" />
						</button>
					</div>
				</SettingRow>
				<SettingRow title={labels.sandboxTitle} description={labels.sandboxDescription}>
					<MotionSelect
						value={executionMode}
						onValueChange={onExecutionModeChange}
						triggerClassName="min-w-[120px]"
						options={[
							{ value: "full-access", label: labels.fullAccess },
							{
								value: "sandbox",
								label: labels.useSandbox,
								disabled: Boolean(sandboxUnavailableReason),
								title: sandboxUnavailableReason ?? undefined,
							},
						]}
					/>
				</SettingRow>
			</SettingSection>

			<NotificationSettingsView {...notifications} section={sections.notifications} />

			{networkSection}

			<SettingSection title={labels.sections.app} section={sections.app}>
				{/* 与下方 App 引导同一 SettingRow：左标题+描述，右 outline sm 按钮。 */}
				<SettingRow
					title={labels.appVersion}
					description={updatesDescription || undefined}
					border={!updatesDetail}
				>
					{updatesAction}
				</SettingRow>
				{updatesDetail ? <div className="border-b border-border px-5 pb-4">{updatesDetail}</div> : null}
				<SettingRow title={labels.startAppGuide} description={labels.startAppGuideDescription} border={false}>
					<Button size="sm" variant="field" onClick={onStartAppGuide}>
						{labels.startAppGuideAction}
					</Button>
				</SettingRow>
			</SettingSection>

			<SettingSection title={labels.sections.developer} section={sections.developer}>
				<SettingRow title={labels.debugMode} description={labels.debugModeDescription}>
					<Switch checked={debugMode} onCheckedChange={onDebugChange} />
				</SettingRow>
				<SettingRow
					title={labels.exportDiagnostics}
					description={labels.exportDiagnosticsDescription}
					border={false}
				>
					<Button size="sm" variant="field" disabled={exportingDiagnostics} onClick={onExportDiagnostics}>
						{exportingDiagnostics ? labels.exporting : labels.export}
					</Button>
				</SettingRow>
			</SettingSection>
		</div>
	);
}
