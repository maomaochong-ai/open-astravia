import { useTranslation } from "@astravia-org/plugin-sdk";
import { StageDialogContent } from "@astravia-org/theme-ui/plugin-ui";
import { Button, cn, Dialog, DialogClose, DialogDescription, DialogTitle, INPUT_FILL_CLASS, Input } from "@astravia-org/ui";
import { useState } from "react";
import { PluginScope } from "../plugin-portal";
import { toProjectName } from "./gallery-actions";

interface CreateDesignDialogProps {
	/** 新项目会建在哪儿，直接显示给用户看，省得建完不知道东西去了哪。 */
	workspacePath: string;
	busy: boolean;
	/** 从风格库进来时带上体系名：用户刚点的是风格，得让他确认自己在给什么起名。 */
	styleName?: string;
	onCreate(name: string): void;
	onClose(): void;
}

/**
 * 新建设计稿的舞台左侧插画：一块示意性的设计画板。
 * 纯装饰（aria-hidden），用主题语义色画，深浅主题下都不会突兀。
 */
function CreateDesignArtwork() {
	return (
		<div
			aria-hidden
			className="relative aspect-square w-[min(420px,calc(100vw-64px))] overflow-hidden rounded-[28px] bg-card shadow-2xl"
		>
			<div
				className="absolute inset-0 opacity-60"
				style={{
					backgroundImage:
						"radial-gradient(color-mix(in oklab, var(--foreground) 14%, transparent) 1px, transparent 1px)",
					backgroundSize: "18px 18px",
				}}
			/>
			<div className="absolute -left-20 -top-20 size-64 rounded-full bg-primary/30 blur-3xl" />
			<div className="absolute -bottom-24 -right-16 size-64 rounded-full bg-accent/25 blur-3xl" />

			<div className="absolute left-1/2 top-1/2 w-[74%] -translate-x-1/2 -translate-y-1/2 rotate-[-4deg] rounded-2xl bg-background/85 p-4 shadow-2xl backdrop-blur-sm">
				<div className="flex items-center gap-1.5">
					<span className="size-2 rounded-full bg-primary" />
					<span className="h-1.5 w-12 rounded-full bg-foreground/20" />
					<span className="ml-auto flex items-center gap-1">
						<span className="size-2 rounded-full bg-foreground/15" />
						<span className="size-2 rounded-full bg-foreground/15" />
						<span className="size-2 rounded-full bg-foreground/15" />
					</span>
				</div>
				<div className="mt-5 flex gap-3">
					<div className="flex min-w-0 flex-1 flex-col gap-2">
						<div className="h-6 w-4/5 rounded-md bg-foreground/80" />
						<div className="h-3 w-full rounded bg-foreground/15" />
						<div className="h-3 w-2/3 rounded bg-foreground/15" />
						<div className="mt-1 h-6 w-24 rounded-full bg-primary/85" />
					</div>
					<div className="size-20 shrink-0 rounded-xl bg-primary/80" />
				</div>
				<div className="mt-4 grid grid-cols-3 gap-2">
					{[0, 1, 2].map((item) => (
						<div key={item} className="h-10 rounded-lg bg-muted/70" />
					))}
				</div>
			</div>

			<div className="absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-background/85 px-2 py-1.5 shadow-lg backdrop-blur">
				<span className="size-3.5 rounded-full bg-primary" />
				<span className="size-3.5 rounded-full bg-foreground/80" />
				<span className="size-3.5 rounded-full bg-muted-foreground/40" />
				<span className="size-3.5 rounded-full bg-accent" />
				<span className="size-3.5 rounded-full bg-foreground/20" />
			</div>
		</div>
	);
}

/** 新建设计稿：只问一个名字，落点固定在 workspace 下。 */
export function CreateDesignDialog({ workspacePath, busy, styleName, onCreate, onClose }: CreateDesignDialogProps) {
	const { t } = useTranslation();
	const [name, setName] = useState("");
	const normalized = toProjectName(name);
	// 清洗后为空（全是分隔符之类）就不给建，否则会落成一个叫 "design" 的意外项目。
	const canSubmit = !busy && name.trim().length > 0 && normalized.length > 0;
	const title = styleName ? t("gallery.create.withStyle", { name: styleName }) : t("gallery.create.title");

	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
		>
			<StageDialogContent
				closeLabel={t("ds.close")}
				artwork={
					<PluginScope>
						<CreateDesignArtwork />
					</PluginScope>
				}
			>
				<PluginScope>
					<form
						className="flex flex-col"
						onSubmit={(event) => {
							event.preventDefault();
							if (canSubmit) onCreate(normalized);
						}}
					>
						<DialogTitle className="text-[20px] leading-snug font-semibold tracking-tight text-foreground">
							{title}
						</DialogTitle>
						<DialogDescription className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
							{t("gallery.create.description")}
						</DialogDescription>
						<Input
							// biome-ignore lint/a11y/noAutofocus: 舞台只有这一个输入框，打开就该能直接敲
							autoFocus
							value={name}
							onChange={(event) => setName(event.target.value)}
							placeholder={t("gallery.create.placeholder")}
							aria-label={t("gallery.create.title")}
							className={cn(INPUT_FILL_CLASS, "mt-6")}
						/>
						<p className="mt-2 break-all text-[11px] leading-relaxed text-muted-foreground" title={workspacePath}>
							{t("gallery.create.location", { path: `${workspacePath}/${normalized || "…"}` })}
						</p>
						<Button type="submit" variant="primary" className="mt-6 w-full" disabled={!canSubmit}>
							{busy ? t("gallery.create.busy") : t("gallery.create.confirm")}
						</Button>
						<DialogClose asChild>
							<Button type="button" variant="field" className="mt-2 w-full">
								{t("gallery.action.cancel")}
							</Button>
						</DialogClose>
					</form>
				</PluginScope>
			</StageDialogContent>
		</Dialog>
	);
}
