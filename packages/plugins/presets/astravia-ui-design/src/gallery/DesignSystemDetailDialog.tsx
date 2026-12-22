import { useTranslation } from "@astravia-org/plugin-sdk";
import { StageDialogContent } from "@astravia-org/theme-ui/plugin-ui";
import { Button, Dialog, DialogDescription, DialogTitle } from "@astravia-org/ui";
import { useEffect, useMemo, useState } from "react";
import { DesignSystemPreview } from "../canvas/DesignSystemPreview";
import { designSystemCategoryLabel, designSystemTagline } from "../design-systems/labels";
import { parsePreviewTokens } from "../design-systems/preview-tokens";
import type { DesignSystem } from "../design-systems/types";
import { getPluginCtx, notify } from "../plugin-context";
import { PluginScope } from "../plugin-portal";
import { DesignSystemDemo, designSystemDemoHtml } from "./DesignSystemDemo";
import { openDemoInBrowser } from "./open-demo";

interface DesignSystemDetailDialogProps {
	system: DesignSystem;
	busy: boolean;
	/** 右侧「使用这套风格」：由调用方接管后续流程（问项目名 → 建项目）。 */
	onUse(system: DesignSystem): void;
	onClose(): void;
}

/** 详情里的配色条按这个顺序取色，缺哪个跳过哪个。 */
const PALETTE_KEYS = ["primary", "accent", "surface", "surface-raised", "surface-foreground", "muted", "danger"];

/**
 * 一套设计体系的详情舞台：左边大图预览，右边名称、配色、元信息与操作。
 * 有 demo 就常开自动滚动；没有就用 token 色板。
 */
export function DesignSystemDetailDialog({ system, busy, onUse, onClose }: DesignSystemDetailDialogProps) {
	const { t, locale } = useTranslation();
	const [opening, setOpening] = useState(false);
	/** 舞台先以静态预览打开，稍后再挂真实 demo iframe：整页文档解析不挡开启动画。 */
	const [demoReady, setDemoReady] = useState(false);
	const hasDemo = designSystemDemoHtml(system) !== null;
	useEffect(() => {
		if (!hasDemo) return;
		const timer = window.setTimeout(() => setDemoReady(true), 120);
		return () => window.clearTimeout(timer);
	}, [hasDemo, system.id]);
	const palette = useMemo(() => {
		const { colors } = parsePreviewTokens(system.themeCss);
		return PALETTE_KEYS.map((key) => ({ key, value: colors[key] })).filter(
			(entry): entry is { key: string; value: string } => Boolean(entry.value),
		);
	}, [system.themeCss]);
	// tagline 有译文时 blurb 是补充信息；两者相同就没必要念两遍。
	const tagline = designSystemTagline(system, locale, t);
	const blurb = system.blurb !== tagline ? system.blurb : null;

	const onOpenDemo = async (): Promise<void> => {
		setOpening(true);
		try {
			if (await openDemoInBrowser(system)) {
				notify({ message: t("gallery.detail.openDemo.hint"), durationMs: 4000 });
			}
		} catch (error) {
			notify({ message: t("gallery.detail.openDemo.failed"), error });
		} finally {
			setOpening(false);
		}
	};

	const onOpenSource = (): void => {
		if (!system.source) return;
		void getPluginCtx()
			.ui.openExternal(system.source)
			.catch((error: unknown) => notify({ message: t("gallery.detail.openDemo.failed"), error }));
	};

	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
		>
			<StageDialogContent
				closeLabel={t("ds.close")}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<PluginScope>
						<div
							className="aspect-[4/3] shrink-0 overflow-hidden"
							style={{
								// 预览框按 demo 的 1280×960 视口保持 4:3，尽量大但给右侧详情列留出空间。
								width: "min(860px, calc(100vw - 344px), calc((100vh - 160px) * 4 / 3))",
								maskImage:
									"linear-gradient(to bottom, transparent 0, #000 72px, #000 calc(100% - 72px), transparent 100%)",
								WebkitMaskImage:
									"linear-gradient(to bottom, transparent 0, #000 72px, #000 calc(100% - 72px), transparent 100%)",
							}}
						>
							{hasDemo && demoReady ? (
								<DesignSystemDemo system={system} active={false} manualScroll className="h-full w-full" />
							) : (
								<DesignSystemPreview system={system} className="h-full w-full" />
							)}
						</div>
					</PluginScope>
				}
			>
				<PluginScope>
					<div className="flex flex-col">
						<div className="flex items-center gap-2">
							<span
								title={t(system.vibe === "dark" ? "ds.vibe.dark" : "ds.vibe.light")}
								className={`size-2.5 shrink-0 rounded-full border ${
									system.vibe === "dark" ? "border-zinc-500 bg-zinc-900" : "border-zinc-300 bg-zinc-50"
								}`}
							/>
							<DialogTitle className="min-w-0 truncate text-[20px] font-semibold tracking-tight text-foreground">
								{system.name}
							</DialogTitle>
						</div>
						<span className="mt-2 self-start rounded-full bg-accent px-2 py-0.5 text-[10px] text-muted-foreground">
							{designSystemCategoryLabel(system, t)}
						</span>
						<DialogDescription className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
							{tagline}
						</DialogDescription>
						{blurb ? <p className="mt-1 text-xs leading-relaxed text-muted-foreground/80">{blurb}</p> : null}

						{palette.length > 0 ? (
							<div className="mt-5">
								<h3 className="text-xs font-medium text-muted-foreground">{t("gallery.detail.palette")}</h3>
								<div className="mt-2 flex flex-wrap gap-2">
									{palette.map((entry) => (
										<span
											key={entry.key}
											title={`${entry.key}: ${entry.value}`}
											className="size-7 rounded-lg border border-border shadow-sm"
											style={{ backgroundColor: entry.value }}
										/>
									))}
								</div>
							</div>
						) : null}

						<dl className="mt-5 flex flex-col gap-1.5 text-xs text-muted-foreground">
							<div className="flex items-center justify-between gap-2">
								<dt>{t("gallery.detail.resources")}</dt>
								<dd className="tabular-nums text-foreground">{system.resources.length}</dd>
							</div>
							{system.author ? (
								<div className="flex items-center justify-between gap-2">
									<dt>{t("gallery.detail.author")}</dt>
									<dd className="min-w-0 truncate text-foreground">{system.author}</dd>
								</div>
							) : null}
							<div className="flex items-center justify-between gap-2">
								<dt>{t("gallery.detail.license")}</dt>
								<dd className="text-foreground">{system.license ?? "MIT"}</dd>
							</div>
						</dl>

						{system.source ? (
							<button
								type="button"
								onClick={onOpenSource}
								className="mt-3 flex items-center gap-1 self-start text-xs text-primary hover:underline"
							>
								{t("gallery.detail.source")}
								<svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
									<path d="M7 17L17 7M9 7h8v8" strokeLinecap="round" strokeLinejoin="round" />
								</svg>
							</button>
						) : null}

						<Button variant="primary" className="mt-6 w-full" disabled={busy} onClick={() => onUse(system)}>
							{t("gallery.detail.use", { name: system.name })}
						</Button>
						{hasDemo ? (
							<Button variant="field" className="mt-2 w-full" disabled={opening} onClick={() => void onOpenDemo()}>
								{opening ? (
									<span className="size-3 animate-spin rounded-full border-[1.5px] border-muted-foreground/40 border-t-muted-foreground" />
								) : null}
								{t("gallery.detail.openDemo")}
							</Button>
						) : null}
					</div>
				</PluginScope>
			</StageDialogContent>
		</Dialog>
	);
}
