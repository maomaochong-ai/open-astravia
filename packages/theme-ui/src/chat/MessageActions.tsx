import type { JSX } from "react";
import { useCallback, useEffect, useRef, useState } from "react";

function cn(...parts: Array<string | false | null | undefined>): string {
	return parts.filter(Boolean).join(" ");
}

export function formatTime(timestamp: number): string {
	// 24 小时制的 HH:mm:ss 与语言无关，固定用 zh-CN 只是为了在所有环境得到同一种写法。
	return new Date(timestamp).toLocaleTimeString("zh-CN", {
		hour12: false,
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	});
}

const relativeTimeFormatters = new Map<string, Intl.RelativeTimeFormat>();

function getRelativeTimeFormatter(locale: string): Intl.RelativeTimeFormat {
	let formatter = relativeTimeFormatters.get(locale);
	if (!formatter) {
		formatter = new Intl.RelativeTimeFormat(locale, { numeric: "always", style: "narrow" });
		relativeTimeFormatters.set(locale, formatter);
	}
	return formatter;
}

/**
 * 回复结束多久了；不到 5 分钟不显示。
 *
 * 传 `locale`（界面语言）时，中文以外的语言交给 Intl 按该语言写，例如 `5m ago`、`3h ago`、`2d ago`。
 * 中文（以及不传 `locale`）保持原来的写法：Intl 没有「1小时35分钟前」这种小时加分钟的组合，
 * 直接换成 Intl 会让 60 到 119 分钟之间丢掉分钟，所以中文单独走下面的分支。
 */
export function formatRelativeTime(timestamp: number, now: number, locale?: string): string | null {
	const diffMinutes = Math.floor((now - timestamp) / 60000);
	if (diffMinutes < 5) return null;
	if (locale && !locale.toLowerCase().startsWith("zh")) {
		const format = getRelativeTimeFormatter(locale);
		if (diffMinutes < 60) return format.format(-diffMinutes, "minute");
		if (diffMinutes < 1440) return format.format(-Math.floor(diffMinutes / 60), "hour");
		return format.format(-Math.floor(diffMinutes / 1440), "day");
	}
	if (diffMinutes < 60) return `${diffMinutes}分钟前`;
	if (diffMinutes < 120) {
		const minutes = diffMinutes % 60;
		return minutes > 0 ? `1小时${minutes}分钟前` : "1小时前";
	}
	if (diffMinutes < 1440) return `${Math.floor(diffMinutes / 60)}小时前`;
	return `${Math.floor(diffMinutes / 1440)}天前`;
}

export function formatDuration(seconds: number): string {
	if (seconds < 60) return `${Math.round(seconds)}秒`;
	return `${Math.floor(seconds / 60)}分${Math.round(seconds % 60)}秒`;
}

export function RelativeTimeLabel({ endedAt, locale }: { endedAt: number; locale?: string }): JSX.Element | null {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 30000);
		return () => window.clearInterval(timer);
	}, []);
	const label = formatRelativeTime(endedAt, now, locale);
	if (!label) return null;
	return (
		<span className="text-[11px] text-muted-foreground/40" title={formatTime(endedAt)}>
			{label}
		</span>
	);
}

export interface CopyButtonLabels {
	readonly copy: string;
	readonly copied: string;
}

export function CopyButton({
	getText,
	onCopy,
	labels,
}: {
	getText: () => string;
	onCopy?: () => void | Promise<void>;
	labels: CopyButtonLabels;
}): JSX.Element {
	const [copied, setCopied] = useState(false);
	const timerRef = useRef<number | null>(null);

	useEffect(
		() => () => {
			if (timerRef.current !== null) window.clearTimeout(timerRef.current);
		},
		[],
	);

	const onClick = useCallback(() => {
		const text = getText();
		if (!text && !onCopy) return;
		const copy = onCopy ? Promise.resolve().then(onCopy) : navigator.clipboard.writeText(text);
		void copy.then(
			() => {
				setCopied(true);
				if (timerRef.current !== null) window.clearTimeout(timerRef.current);
				timerRef.current = window.setTimeout(() => {
					setCopied(false);
					timerRef.current = null;
				}, 1500);
			},
			(error) => {
				console.warn("[MessageActions] copy failed", error);
			},
		);
	}, [getText, onCopy]);

	const label = copied ? labels.copied : labels.copy;
	return (
		<button
			type="button"
			onClick={onClick}
			title={label}
			aria-label={label}
			className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground/45 transition-colors hover:bg-muted/60 hover:text-foreground"
		>
			<span
				className={cn(
					"h-3.5 w-3.5",
					copied ? "icon-[mdi--check]" : "icon-[solar--copy-linear]",
				)}
			/>
		</button>
	);
}
