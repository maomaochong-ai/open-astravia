import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@astravia-org/plugin-sdk";
import { Button, IconButton } from "../interactive/ig-ui";
import { RiArrowLeftSLine, RiArrowRightSLine, RiFilmLine } from "../interactive/ig-icons";

export interface RemakeRecentItemView {
	readonly id: string;
	readonly name: string;
	readonly updatedAt: string;
	readonly coverUrl?: string;
	readonly details: string;
	readonly loading: boolean;
	readonly disabled: boolean;
}

/** Upstream `RecentProjectTrack` treatment: snap-scrolling poster cards with edge fade and arrows. */
export function RemakeRecentTrack({
	items,
	onOpen,
}: {
	items: readonly RemakeRecentItemView[];
	onOpen: (id: string) => void;
}) {
	const { t, locale } = useTranslation();
	const zh = locale.toLowerCase().startsWith("zh");
	const date = useMemo(
		() =>
			new Intl.DateTimeFormat(zh ? "zh-CN" : locale, {
				month: "short",
				day: "numeric",
				hour: "2-digit",
				minute: "2-digit",
				hour12: false,
			}),
		[locale, zh],
	);
	const track = useRef<HTMLDivElement>(null);
	const [edges, setEdges] = useState({ left: false, right: false });

	useEffect(() => {
		const el = track.current;
		if (!el) return;
		const update = () => {
			const left = el.scrollLeft > 1;
			const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
			setEdges((previous) => (previous.left === left && previous.right === right ? previous : { left, right }));
		};
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
		if (!observer) update();
		observer?.observe(el);
		if (el.firstElementChild) observer?.observe(el.firstElementChild);
		el.addEventListener("scroll", update, { passive: true });
		return () => {
			observer?.disconnect();
			el.removeEventListener("scroll", update);
		};
	}, [items.length]);

	const scroll = (direction: number) => {
		const el = track.current;
		if (!el) return;
		const [first, second] = Array.from(el.children);
		if (!first || !second) return;
		const step = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
		if (step <= 0) return;
		const index =
			direction > 0 ? Math.floor((el.scrollLeft + 1) / step) + 1 : Math.ceil((el.scrollLeft - 1) / step) - 1;
		el.scrollTo({ left: index * step });
	};

	return (
		<div className="rmk-recent-projects" role="group" aria-label={t("studio.remake.recent.title")}>
			<div className="rmk-recent-track" ref={track} data-fade-right={edges.right || undefined}>
				{items.map((item) => {
					const updated = Date.parse(item.updatedAt);
					const timestamp = Number.isFinite(updated) ? date.format(updated) : "";
					const label = `${t("studio.remake.recent.open")} ${item.name} ${timestamp}`.trim();
					return (
						<Button
							key={item.id}
							type="button"
							variant="plain"
							className="rmk-recent-item"
							title={`${item.name}\n${item.details}`}
							aria-label={`${label} · ${item.details}`}
							disabled={item.disabled}
							loading={item.loading}
							data-testid={`remake-recent-${item.id}`}
							onClick={() => onOpen(item.id)}
						>
							<span className="rmk-recent-poster">
								{item.coverUrl ? (
									<img src={item.coverUrl} alt="" loading="lazy" decoding="async" />
								) : (
									<span className="rmk-recent-fallback">
										<RiFilmLine size={22} />
									</span>
								)}
							</span>
							<span className="rmk-recent-copy">
								<strong className="rmk-recent-title">{item.name}</strong>
								{timestamp ? (
									<time className="rmk-recent-time" dateTime={item.updatedAt}>
										{timestamp}
									</time>
								) : null}
							</span>
						</Button>
					);
				})}
			</div>
			{edges.left ? (
				<IconButton
					type="button"
					variant="plain"
					className="rmk-recent-arrow is-left"
					aria-label={t("studio.remake.recent.scrollLeft")}
					icon={<RiArrowLeftSLine size={16} />}
					onClick={() => scroll(-1)}
				/>
			) : null}
			{edges.right ? (
				<IconButton
					type="button"
					variant="plain"
					className="rmk-recent-arrow is-right"
					aria-label={t("studio.remake.recent.scrollRight")}
					icon={<RiArrowRightSLine size={16} />}
					onClick={() => scroll(1)}
				/>
			) : null}
		</div>
	);
}
