import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import { Button, cn } from "@astravia-org/ui";
import { Dialog } from "radix-ui";
import { useTranslation } from "react-i18next";

const STRIPES = "repeating-linear-gradient(135deg, currentColor 0 1.5px, transparent 1.5px 9px)";

/** 插件包还没有可授权内容时的舞台：正在读取，或者装不了。 */
export function PluginPackageStatusStageView({
	fileName,
	tone,
	title,
	description,
	detail,
	onClose,
}: {
	fileName: string;
	tone: "reading" | "failed";
	title: string;
	description: string;
	/** 主进程给出的具体原因，便于反馈给插件作者。 */
	detail?: string;
	onClose: () => void;
}): JSX.Element {
	const { t } = useTranslation("common");
	const failed = tone === "failed";
	return (
		<Dialog.Root
			open
			onOpenChange={(next) => {
				if (!next) onClose();
			}}
		>
			<StageDialogContent
				closeLabel={t("actions.close")}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<div className="relative w-[min(460px,calc(100vw-64px))] overflow-hidden rounded-2xl bg-muted px-7 pt-7 pb-8 dark:bg-card">
						<div
							aria-hidden
							className={cn("absolute inset-0 opacity-5", failed ? "text-destructive" : "text-foreground")}
							style={{ backgroundImage: STRIPES }}
						/>
						<span
							aria-hidden
							className="relative flex h-11 w-11 items-center justify-center rounded-xl bg-foreground text-background"
						>
							<span
								className={cn(
									"h-6 w-6",
									failed ? "icon-[solar--danger-triangle-linear]" : "icon-[solar--box-minimalistic-linear]",
								)}
							/>
						</span>
						<div className="relative mt-12 truncate text-[20px] font-semibold text-foreground" title={fileName}>
							{fileName}
						</div>
					</div>
				}
			>
				<Dialog.Title className="text-[20px] font-semibold tracking-tight text-foreground">{title}</Dialog.Title>
				<Dialog.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
					{description}
				</Dialog.Description>
				{detail ? (
					<p role="alert" className="mt-4 break-words text-[12px] leading-relaxed text-destructive">
						{detail}
					</p>
				) : null}
				<Button variant="secondary" className="mt-7 w-full" onClick={onClose}>
					{t(failed ? "actions.close" : "actions.cancel")}
				</Button>
			</StageDialogContent>
		</Dialog.Root>
	);
}
