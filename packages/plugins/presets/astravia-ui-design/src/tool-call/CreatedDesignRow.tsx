import { type PluginToolCallSlotProps, useActiveConversation, useTranslation } from "@astravia-org/plugin-sdk";
import { DesignIcon, openCanvasFor } from "../header/canvas-header-action";
import { createdDesignOf } from "./created-design";

// 图标、间距与内边距和宿主的步骤行一致，才能和上下的步骤左对齐。
const ROW = "flex w-fit max-w-full min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-[12px]";

/**
 * `astravia_design_create` 在工作过程里的那一行：设计名、类型与尺寸，点一下打开画布。
 *
 * 结果里的其余内容（发牌候选、下一步说明）是写给模型看的，不展示；真要用户挑方向时
 * 模型会另外提问。没建成、还没建好或取不到项目目录时没有画布可开，只是一行文字。
 */
export function CreatedDesignRow({ toolCall }: PluginToolCallSlotProps): JSX.Element {
	const { t } = useTranslation();
	const { cwd } = useActiveConversation();
	const { state, name, product, size, astraviaDesignPath, error } = createdDesignOf(toolCall);

	const label = state === "created" ? t("tool.astravia_design_create") : t(`toolCall.create.${state}`);
	const detail = [
		name,
		error ?? (product ? t(`toolCall.create.product.${product}`) : null),
		size && !error ? `${size.width} × ${size.height}` : null,
	]
		.filter((part) => part !== null)
		.join(" · ");

	const content = (
		<>
			{state === "creating" ? (
				<span aria-hidden className="icon-[solar--refresh-linear] size-3.5 shrink-0 animate-spin text-muted-foreground/50" />
			) : (
				<DesignIcon className={`size-3.5 shrink-0 ${state === "failed" ? "text-destructive/70" : "text-muted-foreground"}`} />
			)}
			<span className={`shrink-0 font-medium ${state === "failed" ? "text-destructive/80" : "text-foreground"}`}>
				{label}
			</span>
			{detail ? (
				<span className="min-w-0 truncate tabular-nums text-muted-foreground" title={error ?? astraviaDesignPath ?? undefined}>
					{detail}
				</span>
			) : null}
		</>
	);

	if (state !== "created" || !astraviaDesignPath || !cwd) return <div className={ROW}>{content}</div>;
	return (
		<button
			type="button"
			onClick={() => openCanvasFor(cwd, astraviaDesignPath)}
			className={`${ROW} group/design outline-none transition-colors hover:bg-accent/40 focus-visible:bg-accent/40`}
		>
			{content}
			<span className="shrink-0 text-muted-foreground/60 transition-colors group-hover/design:text-foreground">
				{t("header.openCanvas")}
			</span>
		</button>
	);
}
