/** 详情面板只用留白、字号和平铺色块分层：不画线、不描边、不用渐变。 */

export const DETAIL_SECTION_TITLE = "text-[15px] font-semibold tracking-tight text-foreground";

/** 页尾附属信息的小标题，比章节标题轻一级。 */
export const DETAIL_LABEL = "text-[13px] font-medium text-foreground";

/** 唯一的中性底色。用 foreground 透明度而不是 muted/secondary：部分主题里后两者与面板同色。 */
export const DETAIL_FILL = "rounded-xl bg-foreground/[0.04]";

/** 图标块。 */
export const DETAIL_ICON_TILE = "border-transparent bg-foreground/[0.06]";

/** 面板内的次要按钮，与 DETAIL_FILL 同一套底色。 */
export const DETAIL_BUTTON_FILL = "bg-foreground/[0.06] hover:bg-foreground/10";

/** 能力清单：短条目横排。步骤、对照、Hero、指标各走自己的语义布局。 */
export const DETAIL_FLOW = "grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-x-8 gap-y-6";

export function DetailChapterTitle({ children }: { children: string | undefined }): JSX.Element | null {
	if (!children) return null;
	return <h2 className={DETAIL_SECTION_TITLE}>{children}</h2>;
}
