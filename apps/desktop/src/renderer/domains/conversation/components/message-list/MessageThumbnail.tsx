import type { ReactNode, Ref } from "react";

/** 用户消息里附件的统一缩略图：图片、浏览器截图共用同一种尺寸、圆角与角标。 */
export function MessageThumbnail({
	src,
	alt,
	title,
	badge,
	onOpen,
	openRef,
}: {
	src: string;
	alt: string;
	/** 悬浮提示。 */
	title: string;
	/** 右下角角标，例如「图 1」。 */
	badge: ReactNode;
	onOpen: () => void;
	openRef?: Ref<HTMLButtonElement>;
}) {
	return (
		<button
			ref={openRef}
			type="button"
			onClick={onOpen}
			className="group relative h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-border/60 bg-muted/60 transition-colors hover:border-primary/50"
			title={title}
		>
			<img src={src} alt={alt} className="h-full w-full object-cover" />
			<span className="pointer-events-none absolute inset-0 bg-foreground/0 transition-colors group-hover:bg-foreground/10" />
			<span className="pointer-events-none absolute bottom-1 right-1 flex items-center gap-0.5 rounded bg-foreground/45 px-1 text-[9px] font-medium leading-[1.4] text-background/90">
				{badge}
			</span>
		</button>
	);
}
