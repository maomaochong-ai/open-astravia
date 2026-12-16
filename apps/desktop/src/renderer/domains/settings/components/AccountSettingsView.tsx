import { APP_ICON_DEFAULT_DATA_URL } from "@domains/settings/app-icon-previews";
import { UserAvatar } from "@shared/components/UserAvatar";
import { SubscriptionCardsView, TokenActivityChartView } from "@astravia-org/theme-ui/settings";
import { Button, Dialog, DialogContent, DialogTitle } from "@astravia-org/ui";
import { useEffect, useState } from "react";
import { SubscriptionActions } from "./SubscriptionActions";
import { SubscriptionCards } from "./SubscriptionCards";
import { RedeemCodeCard } from "./RedeemCodeCard";
import { TokenActivityChart } from "./TokenActivityChart";
import { UsageStats } from "./UsageStats";
import type { AccountSettingsModel } from "./useAccountSettingsModel";

/** Theme presentation linked for migration inventory (Views implemented in theme-ui). */
export type AccountSettingsThemeViews = {
	readonly cards: typeof SubscriptionCardsView;
	readonly chart: typeof TokenActivityChartView;
};

export interface AccountSettingsViewProps {
	model: AccountSettingsModel;
}

export function AccountSettingsView({ model }: AccountSettingsViewProps): JSX.Element {
	const [dialogOpen, setDialogOpen] = useState(false);
	const [nickname, setNickname] = useState(model.user?.nickname ?? "");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		setNickname(model.user?.nickname ?? "");
	}, [model.user?.nickname]);

	useEffect(() => {
		if (!dialogOpen) return;
		setNickname(model.user?.nickname ?? "");
		setError(null);
	}, [dialogOpen, model.user?.nickname]);

	const handleSaveNickname = async () => {
		setSaving(true);
		setError(null);
		try {
			const result = await model.actions.saveNickname(nickname);
			if (result.ok) {
				setDialogOpen(false);
				return;
			}
			if (result.error) setError(result.error);
		} finally {
			setSaving(false);
		}
	};

	if (!model.user) {
		return (
			<div className="mx-auto w-full max-w-[680px] px-8 pt-2 pb-10">
				{/* 未登录态：与侧栏其它分区同一套「标题 + 无边框圆角卡片 + 嵌套圆角行」，
				    登录按钮嵌在信息行内部，不再单独占一行（设计记录 0007）。 */}
				<div className="rounded-2xl bg-card/60 p-4">
					<div className="flex items-center gap-4 rounded-xl bg-background/50 px-4 py-3.5">
						<img src={APP_ICON_DEFAULT_DATA_URL} alt="" className="size-11 shrink-0 rounded-lg" />
						<div className="min-w-0 flex-1">
							<p className="m-0 text-[13.5px] font-semibold text-foreground">{model.labels.pleaseLogin}</p>
							<p className="mt-1 mb-0 text-[12px] leading-relaxed text-muted-foreground">
								{model.labels.loginHint}
							</p>
						</div>
						<Button
							type="button"
							size="sm"
							variant="outline"
							className="shrink-0 gap-1.5 rounded-lg px-3"
							onClick={model.actions.register}
						>
							<span className="icon-[solar--user-plus-linear] size-3.5" />
							{model.labels.register}
						</Button>
						<Button
							type="button"
							size="sm"
							className="shrink-0 gap-1.5 rounded-lg px-3"
							onClick={model.actions.login}
						>
							<span className="icon-[solar--login-2-linear] size-3.5" />
							{model.labels.login}
						</Button>
					</div>
				</div>
			</div>
		);
	}

	return (
		<div className="mx-auto w-full max-w-[680px] px-8 pt-2 pb-6">
			<div className="mb-5 flex items-center gap-4">
				<div className="relative shrink-0">
					<UserAvatar
						avatar={model.user.avatar}
						nickname={model.user.nickname ?? undefined}
						username={model.user.username}
						className="h-14 w-14 rounded-xl border border-border/60"
					/>
				</div>

				<div className="min-w-0 flex-1">
					<div className="flex items-center gap-2">
						<h1 className="truncate text-[19px] font-semibold leading-tight text-foreground">
							{model.displayName}
						</h1>
						{model.badge && (
							<span
								className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium text-primary-foreground"
								style={{ backgroundColor: model.badge.color }}
								title={model.badge.title}
							>
								{model.badge.text}
							</span>
						)}
						<button
							type="button"
							onClick={() => setDialogOpen(true)}
							title={model.labels.editNickname}
							className="flex shrink-0 items-center rounded-md px-1.5 py-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
						>
							<span className="icon-[mdi--pencil-outline] h-3.5 w-3.5" />
						</button>
					</div>
					<div className="mt-1 truncate font-mono text-[12px] text-muted-foreground">@{model.user.username}</div>
					{model.user.email && (
						<div className="mt-1 flex items-center gap-1.5 text-[12px] text-muted-foreground">
							<span className="icon-[mdi--email-outline] h-3.5 w-3.5" />
							{model.user.email}
						</div>
					)}
				</div>

				<div className="shrink-0 self-start">
					<SubscriptionActions />
				</div>
			</div>

			<SubscriptionCards beforeWindows={<UsageStats />}>
				<TokenActivityChart embedded />
			</SubscriptionCards>

			<RedeemCodeCard />

			{/* 退出登录已移到页头顶栏的按钮组（与搜索按钮同款）；这里不再重复一个入口，
			    否则同一件事会有两个位置，用户也分不清哪个是「官方」的。 */}

			<Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
				<DialogContent
					showCloseButton={false}
					className="flex flex-col gap-0 overflow-hidden rounded-xl bg-card/95 p-0 backdrop-blur-md sm:max-w-[420px]"
				>
					<div className="flex items-center gap-3 px-6 pt-5 pb-3">
						<div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 ring-1 ring-inset ring-primary/20">
							<span className="icon-[mdi--account-edit-outline] h-4 w-4 text-primary" />
						</div>
						<DialogTitle className="text-[15px] font-semibold text-foreground">
							{model.labels.editNickname}
						</DialogTitle>
					</div>

					<div className="px-6 pb-5">
						<input
							type="text"
							value={nickname}
							autoFocus
							onChange={(event) => setNickname(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter") void handleSaveNickname();
							}}
							placeholder={model.labels.enterNickname}
							maxLength={50}
							className="h-10 w-full rounded-lg border-none bg-muted px-3 text-[14px] text-foreground outline-none transition-colors"
						/>
						{error && <p className="mt-2 text-[12px] text-destructive">{error}</p>}
					</div>

					<div className="flex items-center justify-end gap-2 border-t border-border/40 bg-background/30 px-5 py-3">
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setDialogOpen(false)}
						>
							{model.labels.cancel}
						</Button>
						<Button
							type="button"
							variant="primary"
							size="sm"
							disabled={saving || !nickname.trim()}
							onClick={() => void handleSaveNickname()}
						>
							{saving ? model.labels.saving : model.labels.save}
						</Button>
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
}
