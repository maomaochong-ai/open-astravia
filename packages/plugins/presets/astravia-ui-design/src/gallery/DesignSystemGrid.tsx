import { useTranslation } from "@astravia-org/plugin-sdk";
import { Button } from "@astravia-org/ui";
import { DesignSystemTileContent } from "../cards/DesignSystemTileContent";
import { refreshDesignCatalog, useCatalogState } from "../design-systems/index";
import type { DesignSystem } from "../design-systems/types";
import { getPluginCtx } from "../plugin-context";
import { SectionHeader } from "./SectionHeader";
import { useDemoDwell } from "./use-demo-dwell";

/**
 * 侧边栏「设计」页的风格库：和项目卡片同一套宫格语言，作为页面内容的一部分往下滚。
 *
 * 位置由调用方决定——画廊空着时它排在引导语下面当首屏主角，已经有设计时排在项目宫格
 * 之后、留出间距。
 *
 * 内容全部来自远端资源仓库，所以「一套都没有」是真实状态：还在拉时给骨架，拉不到时
 * 给解释和重试，绝不留一块没有说明的空白。
 */
export interface DesignSystemGridProps {
	/** 上方还有别的内容时留出间距，避免和项目宫格糊成一片。 */
	divided?: boolean;
	busy: boolean;
	/** 点了一张风格卡。调用方决定后续（当前是打开详情 Dialog）。 */
	onPick: (system: DesignSystem) => void;
}

/** 固定四列，与上方「我的设计」项目宫格列数与间距对齐。 */
const GRID_CLASS = "grid grid-cols-4 gap-5";
/** 骨架格数：四列铺满两行即可，不必假装有多少套。 */
const SKELETON_COUNT = 8;

export function DesignSystemGrid({ divided = false, busy, onPick }: DesignSystemGridProps) {
	const { t } = useTranslation();
	const { systems, status } = useCatalogState();
	const { demoId, handlersFor } = useDemoDwell();

	return (
		<section className={divided ? "mt-10" : ""}>
			<SectionHeader
				title={t("gallery.styles.title")}
				count={systems.length > 0 ? t("gallery.styles.count", { count: systems.length }) : undefined}
			/>

			{systems.length > 0 ? (
				<div className={GRID_CLASS}>
					{systems.map((system) => (
						<button
							key={system.id}
							type="button"
							disabled={busy}
							onClick={() => onPick(system)}
							{...handlersFor(system.id)}
							aria-label={t("gallery.styles.view", { name: system.name })}
							className="flex aspect-[4/3] min-w-0 flex-col gap-2 overflow-hidden rounded-xl bg-card p-2.5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg disabled:opacity-40"
						>
							<DesignSystemTileContent
								system={system}
								demo={demoId === system.id}
								demoActive={demoId === system.id}
							/>
						</button>
					))}
				</div>
			) : status === "loading" ? (
				<div className={GRID_CLASS} aria-busy="true" aria-label={t("gallery.styles.loading")}>
					{Array.from({ length: SKELETON_COUNT }, (_, index) => (
						<div
							key={`skeleton-${index}`}
							className="aspect-[4/3] animate-pulse rounded-xl bg-accent/40"
						/>
					))}
				</div>
			) : (
				<div className="flex flex-col items-start gap-2 rounded-xl border border-dashed border-border px-4 py-5">
					<p className="text-xs text-foreground">{t("gallery.styles.offline.title")}</p>
					<p className="text-[11px] leading-relaxed text-muted-foreground">
						{t("gallery.styles.offline.description")}
					</p>
					<Button
						variant="field"
						size="sm"
						onClick={() => void refreshDesignCatalog(getPluginCtx(), Date.now(), { force: true })}
					>
						{t("gallery.styles.retry")}
					</Button>
				</div>
			)}
		</section>
	);
}
