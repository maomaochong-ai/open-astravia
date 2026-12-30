import { animate, type MotionValue, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { AppIconChoice } from "@/shared/app-icon";
import {
	HONEYCOMB_ICON_SIZE,
	type HoneycombPoint,
	honeycombBounds,
	honeycombCells,
	honeycombLens,
} from "./app-icon-honeycomb";
import { SquircleIcon, SquircleRing } from "./SquircleIcon";
import type { AppearanceAppIconOption } from "./useAppearanceSettingsModel";

const GLIDE = { type: "spring", stiffness: 260, damping: 30 } as const;
const FALLBACK_VIEWPORT = { width: 820, height: 640 };

interface DialMotion {
	/** 表盘被拖开的位移。 */
	x: MotionValue<number>;
	y: MotionValue<number>;
	/** 放大中心，跟着选中图标滑过去。 */
	focusX: MotionValue<number>;
	focusY: MotionValue<number>;
	width: MotionValue<number>;
	height: MotionValue<number>;
}

function HoneycombIcon({
	cell,
	dial,
	onFocus,
	onPick,
	option,
}: {
	cell: HoneycombPoint;
	dial: DialMotion;
	onFocus: () => void;
	onPick: () => void;
	option: AppearanceAppIconOption;
}): JSX.Element {
	const lens = useTransform(() =>
		honeycombLens(
			cell,
			{ x: dial.x.get(), y: dial.y.get() },
			{ x: dial.focusX.get(), y: dial.focusY.get() },
			{ width: dial.width.get(), height: dial.height.get() },
		),
	);
	// 镜头给的是相对可视区的位置，而图标挂在会被拖走的表盘上，要减掉表盘自己的位移。
	const x = useTransform(() => lens.get().x - dial.x.get());
	const y = useTransform(() => lens.get().y - dial.y.get());
	const scale = useTransform(() => lens.get().scale);
	const opacity = useTransform(() => lens.get().opacity);
	const name = option.pluginName ? `${option.label} · ${option.pluginName}` : option.label;
	return (
		<motion.button
			type="button"
			title={name}
			aria-label={name}
			aria-pressed={option.active}
			onClick={onPick}
			onFocus={onFocus}
			className="absolute top-1/2 left-1/2 cursor-pointer rounded-[28px] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
			style={{
				width: HONEYCOMB_ICON_SIZE,
				height: HONEYCOMB_ICON_SIZE,
				marginLeft: -HONEYCOMB_ICON_SIZE / 2,
				marginTop: -HONEYCOMB_ICON_SIZE / 2,
				x,
				y,
				scale,
				opacity,
			}}
		>
			<SquircleIcon src={option.preview} className="h-full w-full" />
			{option.active && <SquircleRing />}
		</motion.button>
	);
}

/**
 * Apple Watch 表盘式的图标选择：蜂窝排布，可拖动或用触控板滑动浏览，边缘变小变淡。
 * 点一枚立即换上，它滑到正中并成为最大的一枚；点空白处交给 onDismiss。
 */
export function AppIconHoneycomb({
	onDismiss,
	onSelect,
	options,
}: {
	onDismiss: () => void;
	onSelect: (id: AppIconChoice) => void;
	options: AppearanceAppIconOption[];
}): JSX.Element {
	const cells = useMemo(() => honeycombCells(options.length), [options.length]);
	const bounds = useMemo(() => honeycombBounds(cells), [cells]);
	const selected = cells[Math.max(0, options.findIndex((option) => option.active))] ?? { x: 0, y: 0 };
	const reduceMotion = useReducedMotion();

	const x = useMotionValue(-selected.x);
	const y = useMotionValue(-selected.y);
	const focusX = useMotionValue(selected.x);
	const focusY = useMotionValue(selected.y);
	const width = useMotionValue(FALLBACK_VIEWPORT.width);
	const height = useMotionValue(FALLBACK_VIEWPORT.height);
	const dial: DialMotion = { x, y, focusX, focusY, width, height };

	const viewportRef = useRef<HTMLDivElement>(null);
	/** 这次按下已经变成拖动：表盘跟着指针走，松手仍会在同一枚图标上触发 click，要忽略。 */
	const dragged = useRef(false);
	/** 指针按下也会带来焦点，只有键盘移动焦点时才需要把图标带到中心。 */
	const pointerDown = useRef(false);

	useLayoutEffect(() => {
		const measure = () => {
			const element = viewportRef.current;
			if (!element?.clientWidth || !element.clientHeight) return;
			width.set(element.clientWidth);
			height.set(element.clientHeight);
		};
		measure();
		window.addEventListener("resize", measure);
		return () => window.removeEventListener("resize", measure);
	}, [width, height]);

	useEffect(() => {
		const release = () => {
			pointerDown.current = false;
		};
		window.addEventListener("pointerup", release);
		window.addEventListener("pointercancel", release);
		return () => {
			window.removeEventListener("pointerup", release);
			window.removeEventListener("pointercancel", release);
		};
	}, []);

	const glide = reduceMotion ? { duration: 0 } : GLIDE;
	const center = (cell: HoneycombPoint) => {
		animate(x, -cell.x, glide);
		animate(y, -cell.y, glide);
	};
	useEffect(() => {
		const transition = reduceMotion ? { duration: 0 } : GLIDE;
		const running = [animate(focusX, selected.x, transition), animate(focusY, selected.y, transition)];
		return () => {
			for (const animation of running) animation.stop();
		};
	}, [focusX, focusY, selected.x, selected.y, reduceMotion]);

	const pan = (value: MotionValue<number>, delta: number, limit: number) => {
		value.stop();
		value.set(Math.min(limit, Math.max(-limit, value.get() - delta)));
	};

	return (
		<div
			ref={viewportRef}
			// overflow-clip 而不是 hidden：hidden 仍可被焦点滚动，会把表盘顶偏。
			className="relative h-[min(640px,calc(100vh-80px))] w-[min(820px,calc(100vw-64px))] cursor-grab touch-none overflow-clip select-none active:cursor-grabbing"
			onPointerDownCapture={() => {
				dragged.current = false;
				pointerDown.current = true;
			}}
			onWheel={(event) => {
				pan(x, event.deltaX, bounds.x);
				pan(y, event.deltaY, bounds.y);
			}}
			onClick={(event) => {
				if (!dragged.current && !(event.target as HTMLElement).closest("button")) onDismiss();
			}}
		>
			<motion.div
				drag
				dragConstraints={{ left: -bounds.x, right: bounds.x, top: -bounds.y, bottom: bounds.y }}
				dragElastic={0.2}
				onDragStart={() => {
					dragged.current = true;
				}}
				// 比可视区大出一圈，拖到头时空白处也还抓得住。
				className="absolute -inset-[600px]"
				style={{ x, y }}
			>
				{options.map((option, index) => {
					const cell = cells[index];
					return (
						<HoneycombIcon
							key={option.id}
							cell={cell}
							dial={dial}
							option={option}
							onFocus={() => {
								if (!pointerDown.current) center(cell);
							}}
							onPick={() => {
								if (dragged.current) return;
								center(cell);
								if (!option.active) onSelect(option.id);
							}}
						/>
					);
				})}
			</motion.div>
		</div>
	);
}
