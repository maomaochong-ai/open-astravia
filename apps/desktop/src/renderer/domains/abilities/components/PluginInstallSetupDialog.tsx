import type { PluginPermission } from "@preload/api";
import { confirmDialogAtom } from "@shared/store/atoms";
import { ScrollFade, StageDialogContent } from "@astravia-org/theme-ui/shared";
import { Button, cn, Switch } from "@astravia-org/ui";
import { useSetAtom } from "jotai";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAbilityText } from "../hooks/useAbilityText";
import { PLUGIN_PERMISSION_LABEL_KEYS, pluginSourceLabelKey } from "../lib/plugin-permission-labels";
import type { AbilitiesModel, PluginAbility } from "../types";
import { AbilityIcon } from "./AbilityIcon";

function sameSet<T extends string>(a: readonly T[], b: readonly T[]): boolean {
	return a.length === b.length && a.every((value) => b.includes(value));
}

const SECTION_LABEL_CLASS = "text-[11px] font-medium text-muted-foreground";
const ITEM_CARD_CLASS = "flex min-w-0 items-center gap-2.5 rounded-xl bg-muted px-3 py-2.5 dark:bg-card";
const ADDED_BADGE_CLASS = "shrink-0 text-[10px] font-medium text-amber-600 dark:text-amber-400";

function SetupIdentity({ item }: { item: PluginAbility }): JSX.Element {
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
				</div>
			</div>
		</header>
	);
}

/**
 * 装完立刻弹的启用 + 授权配置舞台：安装本身不启用插件（plugin catalog 的 enabled 默认 false），
 * 权限与命令首装也全未授予。左侧直接勾选草稿，右侧说明与确认；直接关闭时二次确认。
 */
export function PluginInstallSetupDialog({
	item,
	model,
	onClose,
}: {
	item: PluginAbility;
	model: AbilitiesModel;
	onClose: () => void;
}): JSX.Element {
	const { t } = useTranslation("abilities");
	const { t: tCommon } = useTranslation("common");
	const confirm = useSetAtom(confirmDialogAtom);
	const isUpdate = item.setupMode === "update";
	// 首装默认全开；更新只自动勾选新增权限，保留用户已有授权选择。
	const [enabled, setEnabled] = useState(() => (isUpdate ? item.enabled : true));
	const [granted, setGranted] = useState<PluginPermission[]>(() =>
		isUpdate
			? Array.from(new Set([...item.grantedPermissions, ...(item.permissionChanges?.added ?? [])]))
			: [...item.permissions],
	);
	const [grantedCommands, setGrantedCommands] = useState<string[]>(() =>
		isUpdate
			? Array.from(new Set([...item.grantedCommands, ...(item.commandChanges?.added ?? [])]))
			: [...item.commands],
	);
	const [submitting, setSubmitting] = useState(false);

	const dirty =
		enabled !== item.enabled ||
		!sameSet(granted, item.grantedPermissions) ||
		!sameSet(grantedCommands, item.grantedCommands);

	const apply = async (): Promise<void> => {
		setSubmitting(true);
		try {
			await model.applyPluginSetup(item, { enabled, grantedPermissions: granted, grantedCommands });
			onClose();
		} catch {
			// 操作层已写入错误提示；保留弹窗，用户可以重试或调整权限。
		} finally {
			setSubmitting(false);
		}
	};
	const busy = item.busy || submitting;
	const permissionAdded = new Set(item.permissionChanges?.added ?? []);
	const commandAdded = new Set(item.commandChanges?.added ?? []);
	const removedPermissions = item.permissionChanges?.removed ?? [];
	const removedCommands = item.commandChanges?.removed ?? [];

	const requestClose = (): void => {
		if (!dirty) {
			onClose();
			return;
		}
		confirm({
			title: t("plugin.setupDiscardTitle"),
			message: t("plugin.setupDiscardMessage"),
			confirmLabel: t("plugin.setupDiscardConfirm"),
			cancelLabel: tCommon("actions.cancel"),
			variant: "danger",
			onConfirm: onClose,
		});
	};

	return (
		<Dialog.Root
			open
			onOpenChange={(next) => {
				if (!next) requestClose();
			}}
		>
			<StageDialogContent
				closeLabel={tCommon("actions.close")}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<div className="grid w-[min(620px,calc(100vw-64px))] max-w-full grid-cols-1 gap-6 min-[964px]:w-[min(900px,calc(100vw-64px))] min-[964px]:grid-cols-[minmax(0,1fr)_240px] min-[964px]:gap-x-10 min-[964px]:gap-y-0">
						<div className="order-2 flex max-h-[calc(100vh-112px)] min-h-0 min-w-0 flex-col min-[964px]:order-1">
							<SetupIdentity item={item} />
							<ScrollFade
								edges="both"
								fadeSize={24}
								className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5"
							>
								<div className="flex flex-col gap-5">
									<section>
										<h2 className={cn(SECTION_LABEL_CLASS, "mb-1.5")}>
											{t("plugin.setupEnable")}
										</h2>
										<div className="flex min-w-0 items-center justify-between gap-3 rounded-xl bg-muted px-3 py-2.5 dark:bg-card">
											<span className="min-w-0 flex-1 break-words">
												<span className="block text-[12px] text-foreground">
													{t("plugin.setupEnable")}
												</span>
												<span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
													{t("plugin.setupEnableHint")}
												</span>
											</span>
											<Switch
												size="sm"
												className="shrink-0"
												aria-label={t("plugin.setupEnable")}
												checked={enabled}
												disabled={busy}
												onCheckedChange={setEnabled}
											/>
										</div>
									</section>

									{item.permissions.length > 0 || removedPermissions.length > 0 ? (
										<section>
											<h2 className={cn(SECTION_LABEL_CLASS, "mb-1.5")}>
												{t("plugin.permissions")}
											</h2>
											{item.permissions.length > 0 ? (
												<div className="grid grid-cols-2 gap-2">
													{item.permissions.map((permission) => {
														const label = t(PLUGIN_PERMISSION_LABEL_KEYS[permission]);
														return (
															<div key={permission} className={ITEM_CARD_CLASS}>
																<span className="min-w-0 flex-1 break-words text-[12px] text-foreground">
																	{label}
																	{permissionAdded.has(permission) ? (
																		<span className={cn(ADDED_BADGE_CLASS, "ml-2")}>
																			{t("plugin.permissionAdded")}
																		</span>
																	) : null}
																</span>
																<Switch
																	size="sm"
																	className="shrink-0"
																	aria-label={label}
																	checked={granted.includes(permission)}
																	disabled={busy}
																	onCheckedChange={(checked) =>
																		setGranted((current) =>
																			checked
																				? [...current, permission]
																				: current.filter(
																						(value) =>
																							value !== permission,
																					),
																		)
																	}
																/>
															</div>
														);
													})}
												</div>
											) : null}
											{removedPermissions.length > 0 ? (
												<div className="mt-1.5 flex flex-col gap-1.5">
													{removedPermissions.map((permission) => (
														<div
															key={`removed-${permission}`}
															className="flex items-center justify-between gap-3 rounded-xl bg-muted/60 px-3 py-2 text-[12px] text-muted-foreground dark:bg-card/60"
														>
															<span className="min-w-0 flex-1 break-words">
																{t(PLUGIN_PERMISSION_LABEL_KEYS[permission])}
															</span>
															<span className="shrink-0 text-[10px] text-muted-foreground">
																{t("plugin.permissionRemoved")}
															</span>
														</div>
													))}
												</div>
											) : null}
										</section>
									) : null}

									{item.commands.length > 0 || removedCommands.length > 0 ? (
										<section>
											<div className="mb-1.5 flex items-baseline justify-between gap-3">
												<h2 className={SECTION_LABEL_CLASS}>
													{t("plugin.commands")}
												</h2>
												<span className="text-[11px] text-muted-foreground/65">
													{t("plugin.commandsHint")}
												</span>
											</div>
											{item.commands.length > 0 ? (
												<div className="grid grid-cols-2 gap-2">
													{item.commands.map((command) => (
														<div key={command} className={ITEM_CARD_CLASS}>
															<span
																aria-hidden
																className="icon-[solar--command-linear] h-3.5 w-3.5 shrink-0 text-muted-foreground/70"
															/>
															<code
																className="min-w-0 flex-1 truncate font-mono text-[12px] text-foreground"
																title={command}
															>
																{command}
															</code>
															{commandAdded.has(command) ? (
																<span className={ADDED_BADGE_CLASS}>
																	{t("plugin.permissionAdded")}
																</span>
															) : null}
															<Switch
																size="sm"
																className="shrink-0"
																aria-label={`${t("plugin.commands")}: ${command}`}
																checked={grantedCommands.includes(command)}
																disabled={busy}
																onCheckedChange={(checked) =>
																	setGrantedCommands((current) =>
																		checked
																			? [...current, command]
																			: current.filter(
																					(value) => value !== command,
																				),
																	)
																}
															/>
														</div>
													))}
												</div>
											) : null}
											{removedCommands.length > 0 ? (
												<div className="mt-1.5 flex flex-col gap-1.5">
													{removedCommands.map((command) => (
														<div
															key={`removed-command-${command}`}
															className="flex items-center justify-between gap-3 rounded-xl bg-muted/60 px-3 py-2 text-[12px] text-muted-foreground dark:bg-card/60"
														>
															<code className="min-w-0 flex-1 truncate font-mono">
																{command}
															</code>
															<span className="shrink-0 text-[10px]">
																{t("plugin.permissionRemoved")}
															</span>
														</div>
													))}
												</div>
											) : null}
										</section>
									) : null}
								</div>
							</ScrollFade>
						</div>
						<div className="order-1 flex max-h-[calc(100vh-112px)] min-h-0 min-w-0 flex-col min-[964px]:order-2">
							<Dialog.Title className="shrink-0 text-[20px] font-semibold tracking-tight text-foreground">
								{t("plugin.setupDialog")}
							</Dialog.Title>
							<Dialog.Description className="mt-2 shrink-0 text-[13px] leading-relaxed text-muted-foreground">
								{isUpdate ? t("plugin.updateSetupDialogHint") : t("plugin.setupDialogHint")}
							</Dialog.Description>
							<p className="mt-4 flex shrink-0 items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
								<span
									aria-hidden
									className="icon-[solar--danger-triangle-linear] mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500"
								/>
								<span>
									{item.communityTrust === "unreviewed" || item.communityTrust === "verified"
										? t(`community.notice.${item.communityTrust}`, { author: item.market?.author || item.author })
										: t("plugin.trustNotice")}
								</span>
							</p>
							<Button
								variant="primary"
								className="mt-7 w-full max-w-xs shrink-0"
								disabled={busy}
								aria-busy={submitting}
								onClick={() => void apply()}
							>
								{submitting ? t("operation.applyingSetup") : tCommon("actions.confirm")}
							</Button>
							<Button
								variant="ghost"
								size="sm"
								className="mt-2 w-full max-w-xs shrink-0"
								onClick={requestClose}
								disabled={busy}
							>
								{tCommon("actions.cancel")}
							</Button>
						</div>
					</div>
				}
			/>
		</Dialog.Root>
	);
}
