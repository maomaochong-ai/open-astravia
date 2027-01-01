import { SettingRow } from "@astravia-org/theme-ui/settings";
import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import { Button, cn } from "@astravia-org/ui";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";

const GUIDE_STEPS = [
	{ key: "wake", icon: "icon-[solar--microphone-3-linear]" },
	{ key: "target", icon: "icon-[solar--monitor-linear]" },
	{ key: "mode", icon: "icon-[solar--bolt-circle-linear]" },
	{ key: "review", icon: "icon-[solar--history-linear]" },
] as const;

/** 设置页千里眼引导舞台：用四步说明唤醒、操控目标、执行模式与记录查看。 */
export function FarsightGuideStage({ onClose }: { readonly onClose: () => void }): JSX.Element {
	const { t } = useTranslation("settings");
	const [index, setIndex] = useState(0);
	const step = GUIDE_STEPS[index] ?? GUIDE_STEPS[0];
	const last = index === GUIDE_STEPS.length - 1;
	return (
		<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
			<StageDialogContent
				closeLabel={t("farsight.guide.close")}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<div className="flex h-[360px] w-[min(520px,calc(100vw-64px))] flex-col justify-center gap-4 rounded-2xl bg-card p-6">
						<div className="flex items-center gap-3">
							<span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary">
								<span className={cn(step.icon, "h-6 w-6")} aria-hidden="true" />
							</span>
							<div>
								<div className="text-[11px] font-medium text-muted-foreground">
									{index + 1} / {GUIDE_STEPS.length}
								</div>
								<h3 className="mt-0.5 text-[17px] font-semibold text-foreground">
									{t(`farsight.guide.steps.${step.key}.title`)}
								</h3>
							</div>
						</div>
						<p className="text-[13px] leading-relaxed text-muted-foreground">
							{t(`farsight.guide.steps.${step.key}.body`)}
						</p>
						<div className="grid grid-cols-4 gap-2">
							{GUIDE_STEPS.map((item, position) => (
								<button
									key={item.key}
									type="button"
									aria-label={t(`farsight.guide.steps.${item.key}.title`)}
									aria-current={position === index ? "step" : undefined}
									onClick={() => setIndex(position)}
									className={cn(
										"flex h-10 items-center justify-center rounded-lg outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
										position === index
											? "bg-primary/15 text-primary"
											: "bg-secondary/60 text-muted-foreground hover:bg-secondary",
									)}
								>
									<span className={cn(item.icon, "h-4 w-4")} aria-hidden="true" />
								</button>
							))}
						</div>
					</div>
				}
			>
				<Dialog.Title className="text-[17px] font-semibold text-foreground">{t("farsight.guide.title")}</Dialog.Title>
				<Dialog.Description className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
					{t("farsight.guide.description")}
				</Dialog.Description>
				<ol className="mt-4 flex flex-col gap-1">
					{GUIDE_STEPS.map((item, position) => {
						const current = position === index;
						return (
							<li key={item.key}>
								<button
									type="button"
									aria-current={current ? "step" : undefined}
									onClick={() => setIndex(position)}
									className={cn(
										"flex w-full items-center gap-2 rounded-md py-1.5 text-left text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
										current ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
									)}
								>
									<span className="w-3 shrink-0 tabular-nums">{position + 1}</span>
									{t(`farsight.guide.steps.${item.key}.title`)}
								</button>
							</li>
						);
					})}
				</ol>
				<div className="mt-5 flex items-center gap-2">
					<Button size="sm" onClick={() => (last ? onClose() : setIndex(index + 1))}>
						{t(last ? "farsight.guide.done" : "farsight.guide.next")}
					</Button>
					{!last ? (
						<Button size="sm" variant="ghost" onClick={onClose}>
							{t("farsight.guide.close")}
						</Button>
					) : null}
				</div>
			</StageDialogContent>
		</Dialog.Root>
	);
}

/** 设置页里的一行：打开「了解千里眼」舞台。 */
export function FarsightGuideRow(): JSX.Element {
	const { t } = useTranslation("settings");
	const [open, setOpen] = useState(false);
	return (
		<>
			<SettingRow
				title={t("farsight.guide.title")}
				description={t("farsight.guide.description")}
				border={false}
			>
				<Button size="sm" variant="secondary" aria-label={t("farsight.guide.title")} onClick={() => setOpen(true)}>
					{t("farsight.guide.open")}
				</Button>
			</SettingRow>
			{open ? <FarsightGuideStage onClose={() => setOpen(false)} /> : null}
		</>
	);
}
