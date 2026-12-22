import { useTranslation } from "@astravia-org/plugin-sdk";
import { cn, INPUT_FILL_CLASS, Input } from "@astravia-org/ui";
import { useState } from "react";

export interface GallerySearchProps {
	value: string;
	onChange: (value: string) => void;
}

/**
 * 分区标题行最右侧的搜索：收起时是一枚无边框无背景的搜索图标，点开横向展开成输入框。
 * 输入框失焦且为空、或按 Esc 时收回图标。
 */
export function GallerySearch({ value, onChange }: GallerySearchProps) {
	const { t } = useTranslation();
	const [expanded, setExpanded] = useState(() => value.length > 0);

	return (
		<div
			className={cn(
				"flex h-7 shrink-0 items-center overflow-hidden transition-[width] duration-200 ease-out",
				expanded ? "w-44" : "w-7",
			)}
		>
			{expanded ? (
				<div className="relative w-44">
					<svg
						viewBox="0 0 24 24"
						className="pointer-events-none absolute left-1.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/50"
						fill="none"
						stroke="currentColor"
						strokeWidth="2"
						aria-hidden
					>
						<circle cx="11" cy="11" r="7" />
						<path d="M20 20l-3.5-3.5" strokeLinecap="round" />
					</svg>
					<Input
						// biome-ignore lint/a11y/noAutofocus: 点开图标后直接开始输入
						autoFocus
						value={value}
						onChange={(event) => onChange(event.target.value)}
						onBlur={(event) => {
							if (!event.target.value) setExpanded(false);
						}}
						onKeyDown={(event) => {
							if (event.key !== "Escape") return;
							onChange("");
							setExpanded(false);
						}}
						placeholder={t("gallery.search")}
						aria-label={t("gallery.search")}
						// 无边框无背景的极简行内输入：覆盖宿主 Input 的描边、底色与焦点环，
						// 展开前后只变化宽度，视觉上直接从图标里长出来。
						className={cn(
							INPUT_FILL_CLASS,
							"h-7! rounded-none! border-transparent! bg-transparent! px-0! py-0! pl-6! pr-1! text-[12px]! shadow-none! outline-none! placeholder:text-muted-foreground/50! hover:bg-transparent! focus-visible:border-transparent! focus-visible:ring-0!",
						)}
					/>
				</div>
			) : (
				<button
					type="button"
					onClick={() => setExpanded(true)}
					aria-label={t("gallery.search")}
					title={t("gallery.search")}
					className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground"
				>
					<svg
						viewBox="0 0 24 24"
						className="size-3.5"
						fill="none"
						stroke="currentColor"
						strokeWidth="2"
						aria-hidden
					>
						<circle cx="11" cy="11" r="7" />
						<path d="M20 20l-3.5-3.5" strokeLinecap="round" />
					</svg>
				</button>
			)}
		</div>
	);
}
