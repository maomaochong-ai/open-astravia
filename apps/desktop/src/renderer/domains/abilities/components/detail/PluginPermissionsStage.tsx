import type { PluginPermission } from "@preload/api";
import { ScrollFade, StageDialogContent } from "@astravia-org/theme-ui/shared";
import { Button, cn, Switch } from "@astravia-org/ui";
import { Dialog } from "radix-ui";
import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useAbilityText } from "../../hooks/useAbilityText";
import {
	PLUGIN_PERMISSION_GROUPS,
	PLUGIN_PERMISSION_LABEL_KEYS,
	PLUGIN_PERMISSION_PRESENTATIONS,
	type PluginPermissionGroup,
	type PluginPermissionRisk,
	pluginSourceLabelKey,
} from "../../lib/plugin-permission-labels";
import type { AbilitiesModel, PluginAbility } from "../../types";
import { AbilityIcon } from "../AbilityIcon";
import { PluginPermissionVisual } from "./PluginPermissionVisual";

type PermissionView = "config" | "info";

const GROUP_ICONS: Record<PluginPermissionGroup, string> = {
	interface: "icon-[solar--widget-5-linear]",
	projectData: "icon-[solar--folder-with-files-linear]",
	agent: "icon-[solar--chat-round-dots-linear]",
	execution: "icon-[solar--command-linear]",
	intelligence: "icon-[solar--magic-stick-3-linear]",
};

const RISK_DOT_CLASSES: Record<PluginPermissionRisk, string> = {
	low: "bg-muted-foreground/35",
	medium: "bg-amber-500",
	high: "bg-destructive",
};

const RISK_TEXT_CLASSES: Record<PluginPermissionRisk, string> = {
	low: "text-muted-foreground",
	medium: "text-amber-600 dark:text-amber-400",
	high: "text-destructive",
};

const RISK_ICONS: Record<PluginPermissionRisk, string> = {
	low: "icon-[solar--shield-check-linear]",
	medium: "icon-[solar--shield-warning-linear]",
	high: "icon-[solar--danger-triangle-linear]",
};

const SECTION_LABEL_CLASS = "text-[11px] font-medium text-muted-foreground";
const ITEM_CARD_CLASS =
	"flex min-w-0 items-center gap-2.5 rounded-xl bg-muted px-3 py-2.5 dark:bg-card";

function RiskBadge({ risk }: { risk: PluginPermissionRisk }): JSX.Element {
	const { t } = useTranslation("abilities");
	return (
		<span className={cn("shrink-0 text-[10px] font-medium", RISK_TEXT_CLASSES[risk])}>
			{t(`permission.risk.${risk}`)}
		</span>
	);
}

function RiskIcon({ risk }: { risk: PluginPermissionRisk }): JSX.Element {
	return (
		<span aria-hidden className={cn("h-4 w-4 shrink-0", RISK_ICONS[risk], RISK_TEXT_CLASSES[risk])} />
	);
}

function InfoBlock({
	icon,
	title,
	children,
	tone = "neutral",
}: {
	icon: string;
	title: string;
	children: ReactNode;
	tone?: "neutral" | "warning";
}): JSX.Element {
	return (
		<section className="flex items-start gap-2.5">
			<span
				aria-hidden
				className={cn(
					"mt-0.5 h-4 w-4 shrink-0",
					icon,
					tone === "warning" ? "text-amber-500" : "text-muted-foreground",
				)}
			/>
			<div className="min-w-0">
				<h2 className="text-[12px] font-medium text-foreground">{title}</h2>
				<p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{children}</p>
			</div>
		</section>
	);
}

/** 权限页顶部：插件身份 + 当前已开启数量。 */
function PluginIdentity({ item, grantedCount }: { item: PluginAbility; grantedCount: number }): JSX.Element {
	const { t } = useTranslation("abilities");
	const { title } = useAbilityText()(item);
	const plugin = item.plugin;
	const version = plugin?.activeVersion ?? item.version;
	return (
		<header className="flex items-center gap-3 px-1.5 pb-4">
			<AbilityIcon
				icon={item.icon}
				type="plugin"
				className="h-11 w-11 rounded-xl"
				iconClassName="h-5 w-5"
			/>
			<div className="min-w-0 flex-1">
				<div className="truncate text-[15px] font-semibold text-foreground" title={title}>
					{title}
				</div>
				<div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground">
					{version ? <span className="font-mono tabular-nums">v{version}</span> : null}
					{plugin ? (
						<>
							<span aria-hidden className="text-muted-foreground/40">
								·
							</span>
							<span>{t(pluginSourceLabelKey(plugin.source))}</span>
						</>
					) : null}
					{plugin ? (
						<>
							<span aria-hidden className="text-muted-foreground/40">
								·
							</span>
							<span className={cn(plugin.enabled && "text-emerald-500")}>
								{t(plugin.enabled ? "detail.status.enabled" : "detail.status.disabled")}
							</span>
						</>
					) : null}
				</div>
			</div>
			{item.permissions.length > 0 ? (
				<span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
					{t("permission.page.countSummary", {
						granted: grantedCount,
						total: item.permissions.length,
					})}
				</span>
			) : null}
		</header>
	);
}

function PermissionsConfig({
	item,
	model,
	groups,
	readOnlyReason,
}: {
	item: PluginAbility;
	model: AbilitiesModel;
	groups: { group: PluginPermissionGroup; permissions: PluginPermission[] }[];
	readOnlyReason: string | null;
}): JSX.Element {
	const { t } = useTranslation("abilities");
	const plugin = item.plugin;
	const isSystem = plugin?.source === "system";
	const editable = plugin !== null && !isSystem;

	return (
		<ScrollFade edges="both" fadeSize={24} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
			<div className="flex flex-col gap-5">
				{readOnlyReason ? (
					<p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
						<span
							aria-hidden
							className="icon-[solar--lock-keyhole-minimalistic-linear] mt-0.5 h-3.5 w-3.5 shrink-0"
						/>
						<span>{readOnlyReason}</span>
					</p>
				) : null}

				<section aria-label={t("permission.page.permissionsTitle")}>
					<h2 className={cn(SECTION_LABEL_CLASS, "mb-2")}>{t("permission.page.permissionsTitle")}</h2>
					{item.permissions.length > 0 ? (
						<div className="flex flex-col gap-4">
							{groups.map(({ group, permissions }) => (
								<section key={group}>
									<div className="mb-1.5 flex items-center gap-1.5 text-[11px] text-muted-foreground/75">
										<span aria-hidden className={cn("h-3.5 w-3.5", GROUP_ICONS[group])} />
										{t(`permission.group.${group}.title`)}
									</div>
									<div className="grid grid-cols-2 gap-2">
										{permissions.map((permission) => {
											const presentation = PLUGIN_PERMISSION_PRESENTATIONS[permission];
											const label = t(PLUGIN_PERMISSION_LABEL_KEYS[permission]);
											const checked = !plugin
												? false
												: isSystem
													? true
													: item.grantedPermissions.includes(permission);
											return (
												<div key={permission} className={ITEM_CARD_CLASS}>
													<span
														role="img"
														aria-label={t(`permission.risk.${presentation.risk}`)}
														title={t(`permission.risk.${presentation.risk}`)}
														className={cn(
															"h-1.5 w-1.5 shrink-0 rounded-full",
															RISK_DOT_CLASSES[presentation.risk],
														)}
													/>
													<span
														className="min-w-0 flex-1 truncate text-[12px] text-foreground"
														title={label}
													>
														{label}
													</span>
													<Switch
														size="sm"
														className="shrink-0"
														aria-label={t("permission.page.toggleLabel", { permission: label })}
														checked={checked}
														disabled={!editable || item.busy}
														onCheckedChange={(next) =>
															model.setPluginPermission(item, permission, next)
														}
													/>
												</div>
											);
										})}
									</div>
								</section>
							))}
						</div>
					) : (
						<p className="text-[12px] leading-relaxed text-muted-foreground">
							{t(item.commands.length > 0 ? "plugin.noPermissions" : "permission.page.empty")}
						</p>
					)}
				</section>
			</div>
		</ScrollFade>
	);
}

/** 右侧文案下方的可运行指令列表：条目超出时局部滚动。 */
function CommandsList({
	item,
	model,
}: {
	item: PluginAbility;
	model: AbilitiesModel;
}): JSX.Element | null {
	const { t } = useTranslation("abilities");
	if (item.commands.length === 0) return null;
	const plugin = item.plugin;
	const isSystem = plugin?.source === "system";
	const editable = plugin !== null && !isSystem;
	return (
		<section aria-label={t("permission.page.commandsTitle")} className="mt-5 flex min-h-0 flex-1 flex-col">
			<div className="mb-1.5 flex shrink-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
				<h2 className={SECTION_LABEL_CLASS}>{t("permission.page.commandsTitle")}</h2>
				<span className="text-[11px] text-muted-foreground/65">
					{t("permission.page.commandsHint")}
				</span>
			</div>
			<ScrollFade edges="both" fadeSize={20} className="min-h-0 flex-1 overflow-y-auto">
				<ul className="flex flex-col gap-1.5 pr-0.5">
					{item.commands.map((command) => {
						const checked = !plugin
							? false
							: isSystem
								? true
								: item.grantedCommands.includes(command);
						return (
							<li key={command} className={ITEM_CARD_CLASS}>
								<span
									aria-hidden
									className="icon-[solar--command-linear] h-3.5 w-3.5 shrink-0 text-muted-foreground/70"
								/>
								<code className="min-w-0 flex-1 truncate font-mono text-[12px] text-foreground">
									{command}
								</code>
								<Switch
									size="sm"
									className="shrink-0"
									aria-label={t("permission.page.commandToggleLabel", { command })}
									checked={checked}
									disabled={!editable || item.busy}
									onCheckedChange={(next) => model.setPluginCommand(item, command, next)}
								/>
							</li>
						);
					})}
				</ul>
			</ScrollFade>
		</section>
	);
}

function PermissionDetails({
	item,
	groups,
}: {
	item: PluginAbility;
	groups: { group: PluginPermissionGroup; permissions: PluginPermission[] }[];
}): JSX.Element {
	const { t } = useTranslation("abilities");
	const [expandedPermission, setExpandedPermission] = useState<PluginPermission | null>(null);
	return (
		<ScrollFade edges="both" fadeSize={24} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
			<div className="flex flex-col gap-5">
				<InfoBlock icon="icon-[solar--tuning-2-linear]" title={t("permission.page.info.controlTitle")}>
					{t("permission.page.info.controlBody")}
				</InfoBlock>

				<section>
					<h2 className="flex items-center gap-2 text-[12px] font-medium text-foreground">
						<span aria-hidden className="icon-[solar--shield-warning-linear] h-4 w-4 text-muted-foreground" />
						{t("permission.page.info.riskTitle")}
					</h2>
					<ul className="mt-2 flex flex-col gap-1.5">
						{(["low", "medium", "high"] as const).map((risk) => (
							<li key={risk} className="flex items-start gap-2.5">
								<RiskIcon risk={risk} />
								<p className="min-w-0 text-[12px] leading-relaxed text-muted-foreground">
									<span className={cn("font-medium", RISK_TEXT_CLASSES[risk])}>
										{t(`permission.risk.${risk}`)}
									</span>
									<span> · {t(`permission.page.info.risk.${risk}`)}</span>
								</p>
							</li>
						))}
					</ul>
				</section>

				<InfoBlock
					icon="icon-[solar--danger-triangle-linear]"
					title={t("permission.page.info.sandboxTitle")}
					tone="warning"
				>
					{t("permission.page.info.sandboxBody")}
				</InfoBlock>

				{item.commands.length > 0 ? (
					<InfoBlock icon="icon-[solar--command-linear]" title={t("permission.page.info.commandsTitle")}>
						{t("permission.page.info.commandsBody")}
					</InfoBlock>
				) : null}

				<section aria-label={t("permission.page.info.detailsTitle")}>
					<h2 className={cn(SECTION_LABEL_CLASS, "mb-1")}>
						{t("permission.page.info.detailsTitle")}
					</h2>
					<div className="flex flex-col gap-4">
						{groups.map(({ group, permissions }) => (
							<section key={group}>
								<div className="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
									<h3 className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
										<span aria-hidden className={cn("h-3.5 w-3.5", GROUP_ICONS[group])} />
										{t(`permission.group.${group}.title`)}
									</h3>
									<span className="text-[11px] text-muted-foreground/60">
										{t(`permission.group.${group}.description`)}
									</span>
								</div>
								<div className="border-t border-border/30">
									{permissions.map((permission) => {
										const presentation = PLUGIN_PERMISSION_PRESENTATIONS[permission];
										const expanded = expandedPermission === permission;
										const label = t(PLUGIN_PERMISSION_LABEL_KEYS[permission]);
										return (
											<div key={permission} className="border-b border-border/30">
												<button
													type="button"
													aria-expanded={expanded}
													aria-label={label}
													onClick={() =>
														setExpandedPermission(expanded ? null : permission)
													}
													className="flex w-full items-center gap-2.5 py-2.5 text-left outline-none transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
												>
													<RiskIcon risk={presentation.risk} />
													<span className="min-w-0 flex-1 truncate text-[12px] font-medium text-foreground">
														{label}
													</span>
													<RiskBadge risk={presentation.risk} />
													<span
														aria-hidden
														className={cn(
															"icon-[solar--alt-arrow-down-linear] h-3 w-3 shrink-0 text-muted-foreground/60 transition-transform",
															expanded && "rotate-180",
														)}
													/>
												</button>
												{expanded ? (
													<div className="pb-3">
														<p className="text-[12px] leading-relaxed text-muted-foreground">
															{t(presentation.descriptionKey)}
														</p>
														<div className="mt-3 grid gap-4 sm:grid-cols-[minmax(0,220px)_minmax(0,1fr)]">
															<div className="min-w-0">
																<PluginPermissionVisual permission={permission} />
															</div>
															<dl className="min-w-0 space-y-2.5">
																<div>
																	<dt className="flex items-center gap-1.5 text-[11px] font-medium text-foreground">
																		<span
																			aria-hidden
																			className="icon-[solar--target-linear] h-3.5 w-3.5 text-muted-foreground"
																		/>
																		{t("permission.page.scopeTitle")}
																	</dt>
																	<dd className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
																		{t(
																			`permission.page.scope.${presentation.visual}`,
																		)}
																	</dd>
																</div>
																<div>
																	<dt className="flex items-center gap-1.5 text-[11px] font-medium text-foreground">
																		<span
																			aria-hidden
																			className="icon-[solar--shield-warning-linear] h-3.5 w-3.5 text-muted-foreground"
																		/>
																		{t("permission.page.disabledTitle")}
																	</dt>
																	<dd className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
																		{t(
																			`permission.page.disabled.${presentation.visual}`,
																		)}
																	</dd>
																</div>
															</dl>
														</div>
													</div>
												) : null}
											</div>
										);
									})}
								</div>
							</section>
						))}
					</div>
				</section>
			</div>
		</ScrollFade>
	);
}

/**
 * 插件权限配置舞台：宽屏左侧权限、右侧说明与可运行指令；窄屏说明模块排在主体上方。
 * 详情解释与每个权限的作用范围、示意图放在同一舞台的说明视图里。
 */
export function PluginPermissionsStage({
	item,
	model,
	onClose,
}: {
	item: PluginAbility;
	model: AbilitiesModel;
	onClose: () => void;
}): JSX.Element {
	const { t } = useTranslation(["abilities", "common"]);
	const [view, setView] = useState<PermissionView>("config");
	const groups = useMemo(
		() =>
			PLUGIN_PERMISSION_GROUPS.map((group) => ({
				group,
				permissions: item.permissions.filter(
					(permission) => PLUGIN_PERMISSION_PRESENTATIONS[permission].group === group,
				),
			})).filter(({ permissions }) => permissions.length > 0),
		[item.permissions],
	);
	const grantedCount =
		item.plugin?.source === "system" ? item.permissions.length : item.grantedPermissions.length;
	const readOnlyReason = !item.plugin
		? t("permission.page.readOnly.install")
		: item.plugin.source === "system"
			? t("permission.page.readOnly.system")
			: null;

	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
		>
			<StageDialogContent
				closeLabel={t("common:actions.close")}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<div className="grid w-[min(620px,calc(100vw-64px))] max-w-full grid-cols-1 gap-6 min-[964px]:w-[min(900px,calc(100vw-64px))] min-[964px]:grid-cols-[minmax(0,1fr)_240px] min-[964px]:gap-x-10 min-[964px]:gap-y-0">
						<div className="order-2 flex max-h-[calc(100vh-112px)] min-h-0 min-w-0 flex-col min-[964px]:order-1">
							{view === "config" ? (
								<>
									<PluginIdentity item={item} grantedCount={grantedCount} />
									<PermissionsConfig
										item={item}
										model={model}
										groups={groups}
										readOnlyReason={readOnlyReason}
									/>
								</>
							) : (
								<PermissionDetails item={item} groups={groups} />
							)}
						</div>
						<div className="order-1 flex max-h-[calc(100vh-112px)] min-h-0 min-w-0 flex-col min-[964px]:order-2">
							{view === "config" ? (
								<>
									<Dialog.Title className="shrink-0 text-[20px] font-semibold tracking-tight text-foreground">
										{t("permission.page.title")}
									</Dialog.Title>
									<Dialog.Description className="mt-2 shrink-0 text-[13px] leading-relaxed text-muted-foreground">
										{t("permission.page.description")}
									</Dialog.Description>
									<Button
										variant="secondary"
										className="mt-6 w-full max-w-xs shrink-0 justify-between gap-3"
										onClick={() => setView("info")}
									>
										<span className="flex items-center gap-2">
											<span
												aria-hidden
												className="icon-[solar--info-circle-linear] h-4 w-4"
											/>
											{t("permission.page.learn")}
										</span>
										<span
											aria-hidden
											className="icon-[solar--alt-arrow-right-linear] h-3.5 w-3.5 text-muted-foreground"
										/>
									</Button>
									<p className="mt-4 shrink-0 text-[11px] leading-relaxed text-muted-foreground/80">
										{t("permission.page.footerNote")}
									</p>
									<CommandsList item={item} model={model} />
								</>
							) : (
								<>
									<Dialog.Title className="shrink-0 text-[20px] font-semibold tracking-tight text-foreground">
										{t("permission.page.infoTitle")}
									</Dialog.Title>
									<Dialog.Description className="mt-2 shrink-0 text-[13px] leading-relaxed text-muted-foreground">
										{t("permission.page.infoDescription")}
									</Dialog.Description>
									<Button
										variant="secondary"
										className="mt-6 w-full max-w-xs shrink-0 justify-center gap-2"
										onClick={() => setView("config")}
									>
										<span
											aria-hidden
											className="icon-[solar--alt-arrow-left-linear] h-4 w-4"
										/>
										{t("permission.page.backToConfig")}
									</Button>
								</>
							)}
						</div>
					</div>
				}
			/>
		</Dialog.Root>
	);
}
