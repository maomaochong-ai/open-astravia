import { ScrollFade, StageDialogContent } from "@astravia-org/theme-ui/shared";
import { Button, cn } from "@astravia-org/ui";
import { Dialog } from "radix-ui";
import { useTranslation } from "react-i18next";
import type { AbilityBatchUpdateModel, AbilityUpdateRow } from "../hooks/useAbilityBatchUpdate";
import { useAbilityText } from "../hooks/useAbilityText";
import { PLUGIN_PERMISSION_LABEL_KEYS } from "../lib/plugin-permission-labels";
import { AbilityIcon } from "./AbilityIcon";

function useNoticeText(): (row: AbilityUpdateRow) => string | null {
	const { t } = useTranslation("abilities");
	return ({ notice, pluginSetup }) => {
		// 更新后以实际装上的版本为准；更新前只有市场条目里的声明可看。
		const permissions = pluginSetup?.permissionChanges?.added ?? notice.addedPermissions;
		const commands = pluginSetup?.commandChanges?.added ?? notice.addedCommands;
		const parts = [
			permissions.length > 0
				? t("updateAll.addedPermissions", {
						names: permissions
							.map((permission) => {
								const key = PLUGIN_PERMISSION_LABEL_KEYS[permission];
								return key ? t(key) : permission;
							})
							.join(t("updateAll.separator")),
					})
				: null,
			commands.length > 0
				? t("updateAll.addedCommands", { names: commands.join(t("updateAll.separator")) })
				: null,
			notice.needsSetup ? t("updateAll.needsSetup") : null,
		].filter((part): part is string => part !== null);
		return parts.length > 0 ? parts.join(" · ") : null;
	};
}

function RowStatus({ row, onResolve }: { row: AbilityUpdateRow; onResolve: () => void }): JSX.Element | null {
	const { t } = useTranslation("abilities");
	if (row.status === "manual") {
		return (
			<Button variant="secondary" size="xs" className="shrink-0" onClick={onResolve}>
				{t(row.pluginSetup ? "updateAll.reviewPermissions" : "updateAll.finishSetup")}
			</Button>
		);
	}
	if (row.status === "pending") return null;
	const look = {
		updating: { icon: "icon-[solar--refresh-linear] animate-spin", color: "text-muted-foreground" },
		updated: { icon: "icon-[solar--check-circle-linear]", color: "text-emerald-400" },
		failed: { icon: "icon-[solar--danger-circle-linear]", color: "text-destructive" },
	}[row.status];
	return (
		<span className={cn("flex shrink-0 items-center gap-1.5 text-[12px]", look.color)}>
			<span aria-hidden className={cn(look.icon, "h-3.5 w-3.5 shrink-0")} />
			{t(`updateAll.status.${row.status}`)}
		</span>
	);
}

function UpdateRow({ row, onResolve }: { row: AbilityUpdateRow; onResolve: () => void }): JSX.Element {
	const { item } = row;
	const { title } = useAbilityText()(item);
	const notice = useNoticeText()(row);
	return (
		<li className="flex items-center gap-3 px-5 py-2.5">
			<AbilityIcon icon={item.icon} type={item.type} className="h-9 w-9" iconClassName="h-4.5 w-4.5" />
			<div className="min-w-0 flex-1">
				<div className="flex min-w-0 items-baseline gap-2">
					<span className="truncate text-[13px] font-medium text-foreground" title={title}>
						{title}
					</span>
					<span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
						{item.localVersion && item.localVersion !== item.version
							? `${item.localVersion} → ${item.version}`
							: item.version}
					</span>
				</div>
				{row.error ? (
					<p className="mt-0.5 break-words text-[11px] leading-relaxed text-destructive">{row.error}</p>
				) : notice && row.status !== "updated" ? (
					<p className="mt-0.5 break-words text-[11px] leading-relaxed text-amber-600 dark:text-amber-400">{notice}</p>
				) : null}
			</div>
			<RowStatus row={row} onResolve={onResolve} />
		</li>
	);
}

/** 「全部更新」的舞台：左边是扩展清单，右边先确认、再看进度、最后看汇总。 */
export function AbilityUpdatesStage({ model }: { model: AbilityBatchUpdateModel }): JSX.Element {
	const { t } = useTranslation(["abilities", "common"]);
	const { rows, phase, finishedCount } = model;
	const count = (status: AbilityUpdateRow["status"]): number => rows.filter((row) => row.status === status).length;
	const running = phase === "running";
	const description =
		phase === "confirm"
			? t("updateAll.confirmHint")
			: running
				? t("updateAll.runningHint")
				: t("updateAll.summary", { updated: count("updated"), manual: count("manual"), failed: count("failed") });
	return (
		<Dialog.Root
			open={model.open}
			onOpenChange={(next) => {
				if (!next) model.close();
			}}
		>
			<StageDialogContent
				closeLabel={t("common:actions.close")}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<div className="w-[min(520px,calc(100vw-64px))] overflow-hidden rounded-[22px] bg-muted dark:bg-white/[0.05]">
						<ScrollFade edges="both" fadeSize={24} className="max-h-[min(560px,calc(100vh-160px))] overflow-y-auto py-3">
							<ul aria-label={t("updateAll.listLabel")}>
								{rows.map((row) => (
									<UpdateRow key={row.item.id} row={row} onResolve={() => model.resolveManually(row)} />
								))}
							</ul>
						</ScrollFade>
					</div>
				}
			>
				<Dialog.Title className="text-[20px] font-semibold tracking-tight text-foreground">
					{t(`updateAll.title.${phase}`, { count: rows.length })}
				</Dialog.Title>
				<Dialog.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
					{description}
				</Dialog.Description>
				{running ? (
					<div className="mt-7">
						<div
							role="progressbar"
							aria-label={t("updateAll.title.running", { count: rows.length })}
							aria-valuemin={0}
							aria-valuemax={rows.length}
							aria-valuenow={finishedCount}
							className="h-1 overflow-hidden rounded-full bg-muted-foreground/20"
						>
							<div
								className="h-full origin-left rounded-full bg-primary transition-transform duration-300"
								style={{ transform: `scaleX(${rows.length > 0 ? finishedCount / rows.length : 0})` }}
							/>
						</div>
						<p className="mt-2 text-[12px] tabular-nums text-muted-foreground">
							{t("updateAll.progress", { done: finishedCount, total: rows.length })}
						</p>
					</div>
				) : phase === "confirm" ? (
					<>
						<Button variant="primary" className="mt-7 w-full" disabled={rows.length === 0} onClick={model.start}>
							{t("updateAll.confirm", { count: rows.length })}
						</Button>
						<Button variant="ghost" size="sm" className="mt-2 w-full" onClick={model.close}>
							{t("actions.cancel")}
						</Button>
					</>
				) : (
					<Button variant="secondary" className="mt-7 w-full" onClick={model.close}>
						{t("updateAll.done")}
					</Button>
				)}
			</StageDialogContent>
		</Dialog.Root>
	);
}
