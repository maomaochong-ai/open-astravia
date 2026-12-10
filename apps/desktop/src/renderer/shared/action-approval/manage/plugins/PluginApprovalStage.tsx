import { classifyPluginIcon } from "@shared/lib/plugin-icon";
import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import { cn } from "@astravia-org/ui/utils";
import { Dialog } from "radix-ui";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import { splitAddressTail } from "./plugin-install-identity";

/** 包从哪来：`url`/`remote` 是下载，`system` 随应用内置。安装与已安装插件共用这一份映射。 */
export const PLUGIN_SOURCE_ICONS = {
	url: "icon-[solar--link-minimalistic-linear]",
	remote: "icon-[solar--link-minimalistic-linear]",
	archive: "icon-[solar--box-minimalistic-linear]",
	npm: "icon-[mdi--npm]",
	system: "icon-[solar--shield-star-linear]",
} as const;

export interface PluginStageFact {
	key: string;
	label: string;
	value: string;
	/** 摘要与版本用等宽字体对得更齐。 */
	mono?: boolean;
	/** `on` 表示会生效的状态，`warn` 表示值得再看一眼（例如明文 HTTP）。 */
	tone?: "on" | "warn";
}

export interface PluginStageCopy {
	eyebrow: string;
	title: string;
	summary: string;
	whyConfirm: string;
	confirm: string;
	reject: string;
	responding: string;
}

export interface PluginApprovalStageProps {
	/** 这个请求做什么、或包从哪里来，显示在卡片右上角。 */
	tag: { icon: string; label: string };
	/** 已安装插件的清单图标（Iconify 类名或图片地址）；画不出来时退回通用图标。 */
	icon?: string;
	name: string;
	version?: string;
	detail?: string;
	/** 信息行上方的可编辑项：地址、开关选择等。 */
	rows?: ReactNode;
	facts: readonly PluginStageFact[];
	/** 请求读不出来时替换整张插件卡片。 */
	fallback?: ReactNode;
	/** 需要单独说清的后果，例如卸载会清掉的数据。 */
	notice?: string;
	destructive?: boolean;
	copy: PluginStageCopy;
	responding: boolean;
	countdown: string;
	error: string | null;
	canApprove: boolean;
	onApprove: () => void;
	onReject: () => void;
}

const STRIPES = "repeating-linear-gradient(135deg, currentColor 0 1.5px, transparent 1.5px 9px)";
const ROW = "grid min-h-7 grid-cols-[88px_minmax(0,1fr)] items-center gap-4";

/**
 * 插件请求做成一块舞台：左边一张插件卡片，右边做决定。安装与管理（重载、启停、卸载、热更新）
 * 共用这一张卡，用户看到的形态一致。
 * 舞台一直留到用户回答或请求超时；点背景与 Esc 都不收起它——不回答就关掉，代理会一直卡在等确认。
 */
export function PluginApprovalStage({
	tag,
	icon,
	name,
	version,
	detail,
	rows,
	facts,
	fallback,
	notice,
	destructive,
	copy,
	responding,
	countdown,
	error,
	canApprove,
	onApprove,
	onReject,
}: PluginApprovalStageProps): JSX.Element {
	return (
		<Dialog.Root open>
			<StageDialogContent
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<div className="w-[min(460px,calc(100vw-64px))]">
						{fallback ?? (
							<div className="overflow-hidden rounded-[22px] bg-muted dark:bg-white/[0.05]">
								<div className="relative px-7 pt-7 pb-8">
									<div
										aria-hidden
										className={cn(
											"absolute inset-0 opacity-[0.045] dark:opacity-[0.07]",
											destructive ? "text-destructive opacity-[0.07] dark:opacity-[0.1]" : "text-foreground",
										)}
										style={{ backgroundImage: STRIPES }}
									/>
									<div className="relative flex items-center justify-between gap-4">
										<PluginStageIcon key={icon ?? ""} icon={icon} />
										<span
											className={cn(
												"inline-flex items-center gap-1.5 text-[12px]",
												destructive ? "text-destructive" : "text-muted-foreground",
											)}
										>
											<span aria-hidden className={cn(tag.icon, "h-3.5 w-3.5")} />
											{tag.label}
										</span>
									</div>
									<div
										className="relative mt-12 truncate text-[30px] leading-tight font-semibold tracking-tight text-foreground"
										title={name}
									>
										{name || "—"}
									</div>
									{version || detail ? (
										<div className="relative mt-2.5 flex min-w-0 items-center gap-2.5 text-[13px]">
											{version ? (
												<span className="shrink-0 rounded-md bg-background/80 px-1.5 py-0.5 font-mono text-[12px] font-medium text-foreground">
													v{version}
												</span>
											) : null}
											{detail ? (
												<span className="truncate text-muted-foreground" title={detail}>
													{detail}
												</span>
											) : null}
										</div>
									) : null}
								</div>
								{rows || facts.length > 0 ? (
									<dl className="flex flex-col gap-2.5 px-7 pt-5 pb-6 text-[13px]">
										{rows}
										{facts.map((fact) => (
											<PluginStageRow key={fact.key} label={fact.label}>
												<span
													className={cn(
														"flex min-w-0 items-center gap-2 font-medium text-foreground",
														fact.mono && "font-mono text-[12px]",
														fact.tone === "warn" && "text-amber-600 dark:text-amber-400",
													)}
													title={fact.value}
												>
													{fact.tone ? (
														<span
															aria-hidden
															className={cn(
																"h-1.5 w-1.5 shrink-0 rounded-full",
																fact.tone === "on" ? "bg-emerald-500" : "bg-amber-500",
															)}
														/>
													) : null}
													<span className="truncate">{fact.value}</span>
												</span>
											</PluginStageRow>
										))}
									</dl>
								) : null}
							</div>
						)}
					</div>
				}
			>
				<div className="text-[11px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
					{copy.eyebrow}
				</div>
				<Dialog.Title className="mt-2 text-[20px] font-semibold text-foreground">{copy.title}</Dialog.Title>
				<Dialog.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
					{copy.summary}
				</Dialog.Description>
				{notice ? (
					<p className="mt-4 flex gap-2 text-[12px] leading-relaxed text-destructive">
						<span aria-hidden className="icon-[solar--danger-triangle-linear] mt-0.5 h-3.5 w-3.5 shrink-0" />
						{notice}
					</p>
				) : null}
				{error ? (
					<p role="alert" className="mt-4 text-[12px] leading-relaxed text-destructive">
						{error}
					</p>
				) : null}
				<Button
					variant={destructive ? "destructive" : "primary"}
					className="mt-7 w-full"
					disabled={responding || !canApprove}
					onClick={onApprove}
				>
					{responding ? copy.responding : copy.confirm}
				</Button>
				<Button variant="ghost" size="sm" className="mt-2 w-full" disabled={responding} onClick={onReject}>
					{copy.reject}
					{countdown ? <span className="tabular-nums opacity-60">{countdown}</span> : null}
				</Button>
				<p className="mt-5 text-[11px] leading-relaxed text-muted-foreground/80">{copy.whyConfirm}</p>
			</StageDialogContent>
		</Dialog.Root>
	);
}

export function PluginStageRow({ label, children }: { label: string; children: ReactNode }): JSX.Element {
	return (
		<div className={ROW}>
			<dt className="text-muted-foreground">{label}</dt>
			<dd className="flex min-w-0 items-center gap-2">{children}</dd>
		</div>
	);
}

/**
 * 路径或网址：文件夹/域名随空间收成省略号，最后一段始终可读。
 * 给了 `onChange` 时，铅笔把它变成可编辑输入框，填错的地址当场能改。
 */
export function PluginStageAddressRow({
	label,
	value,
	onChange,
	editLabel,
}: {
	label: string;
	value: string;
	onChange?: (value: string) => void;
	editLabel?: string;
}): JSX.Element {
	const [editing, setEditing] = useState(false);
	const [head, tail] = splitAddressTail(value);
	return (
		<PluginStageRow label={label}>
			{editing && onChange ? (
				<input
					// biome-ignore lint/a11y/noAutofocus: the user just asked to edit this field.
					autoFocus
					aria-label={label}
					value={value}
					onChange={(event) => onChange(event.target.value)}
					onBlur={() => setEditing(false)}
					onKeyDown={(event) => {
						if (event.key === "Enter") setEditing(false);
					}}
					spellCheck={false}
					className="h-8 min-w-0 flex-1 rounded-lg bg-background px-2.5 text-[13px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
				/>
			) : (
				<>
					<span className="flex min-w-0 flex-1 font-medium text-foreground" title={value}>
						<span className="truncate text-muted-foreground">{head}</span>
						<span className="max-w-full shrink-0 truncate">{tail || "—"}</span>
					</span>
					{onChange ? (
						<button
							type="button"
							aria-label={editLabel}
							title={editLabel}
							onClick={() => setEditing(true)}
							className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
						>
							<span aria-hidden className="icon-[solar--pen-2-linear] h-3.5 w-3.5" />
						</button>
					) : null}
				</>
			)}
		</PluginStageRow>
	);
}

/** 二选一：一行紧凑的分段控件。 */
export function PluginStageChoiceRow<T extends string | boolean>({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: T;
	options: readonly { value: T; label: string }[];
	onChange: (value: T) => void;
}): JSX.Element {
	return (
		<PluginStageRow label={label}>
			<div role="radiogroup" aria-label={label} className="inline-flex rounded-lg bg-background/70 p-0.5">
				{options.map((option) => (
					<button
						key={String(option.value)}
						type="button"
						role="radio"
						aria-checked={option.value === value}
						onClick={() => onChange(option.value)}
						className={cn(
							"h-7 rounded-md px-3 text-[12px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
							option.value === value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
						)}
					>
						{option.label}
					</button>
				))}
			</div>
		</PluginStageRow>
	);
}

/**
 * 插件自己的图标，画不出来时退回通用图标。Iconify 类名只有在插件样式表带进那条规则、且插件处于激活态时才有图形；
 * 所以这里检测「是否真的画出来了」，而不是留一个空格；图片加载失败同样退回。
 */
function PluginStageIcon({ icon }: { icon?: string }): JSX.Element {
	const classified = classifyPluginIcon(icon);
	const [missing, setMissing] = useState(false);
	const glyphRef = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		const glyph = glyphRef.current;
		if (!glyph) return;
		const drawn = (): boolean => {
			const style = getComputedStyle(glyph);
			const mask = style.getPropertyValue("mask-image") || style.getPropertyValue("-webkit-mask-image");
			return Boolean((mask && mask !== "none") || (style.backgroundImage && style.backgroundImage !== "none"));
		};
		if (drawn()) return;
		// 插件样式表可能晚于首帧插入：等到下一帧再看一次，仍画不出来才退回通用图标。
		const frame = requestAnimationFrame(() => {
			if (!drawn()) setMissing(true);
		});
		return () => cancelAnimationFrame(frame);
	}, []);

	const tile = "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl";
	if (!classified || missing) {
		return (
			<span aria-hidden className={cn(tile, "bg-foreground text-background")}>
				<span className="icon-[solar--widget-add-linear] h-6 w-6" />
			</span>
		);
	}
	if (classified.kind === "class") {
		return (
			<span aria-hidden className={cn(tile, "bg-background text-foreground")}>
				<span ref={glyphRef} className={cn(classified.value, "h-6 w-6")} />
			</span>
		);
	}
	// 打包的图标常见是单色黑图：浅色底板让它在深色模式里也看得见。
	return (
		<span aria-hidden className={cn(tile, "bg-white")}>
			<img
				src={classified.url}
				alt=""
				draggable={false}
				onError={() => setMissing(true)}
				className="h-6 w-6 object-contain"
			/>
		</span>
	);
}
