import type { SkillInfo } from "@preload/api";
import { SkillTypeIcon } from "@astravia-org/theme-ui/skills/skill-icon";
import { pixelBeeIconUrl, swarmWorkerColor } from "@shared/lib/pixel-bee-icon";
import { motion } from "motion/react";
import { SkillListEmpty } from "./SkillListEmpty";
import type { SkillListProps } from "./types";

/** 单行 32px：20px 图标 + 名称 + source 小标签 + 同行右侧灰色描述。 */
function SkillListItem({
	skill,
	index,
	active,
	icon,
	sourceLabel,
	onHover,
	onSelect,
}: {
	skill: SkillInfo;
	index: number;
	active: boolean;
	icon?: string;
	sourceLabel?: string;
	onHover: () => void;
	onSelect: () => void;
}): JSX.Element {
	return (
		<button
			type="button"
			data-index={index}
			onMouseEnter={onHover}
			onClick={onSelect}
			title={skill.description || skill.name}
			className="relative flex h-8 w-full items-center gap-2 px-4 text-left transition-colors"
			style={{
				background: active ? "color-mix(in srgb, var(--primary) 9%, transparent)" : "transparent",
			}}
		>
			{active && (
				<motion.span
					layoutId="command-panel-active-marker"
					className="absolute inset-y-1 left-0 w-0.5 rounded-full bg-primary"
					transition={{ type: "spring", stiffness: 500, damping: 32 }}
				/>
			)}
			{/* 与能力广场同一套图标：市场目录的图 → Solar 预设 → 默认图 */}
			<span className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded border border-border/40 bg-accent/50 text-foreground">
				{skill.swarmColor !== undefined ? (
					<img src={pixelBeeIconUrl("worker", swarmWorkerColor(skill.swarmColor))} alt="" className="h-4 w-4" />
				) : (
					<SkillTypeIcon icon={icon} className="h-3 w-3" />
				)}
			</span>
			<span className="shrink-0 truncate text-[12.5px] font-medium text-foreground">
				{skill.alias || skill.name}
			</span>
			{sourceLabel && (
				<span className="shrink-0 rounded-full bg-primary/10 px-1.5 text-[9px] font-medium text-muted-foreground/60">
					{sourceLabel}
				</span>
			)}
			{skill.description && (
				<span className="min-w-0 flex-1 truncate text-right text-[11px] text-muted-foreground/50">
					{skill.description}
				</span>
			)}
		</button>
	);
}

/**
 * skill 与场景合并后的单列列表。
 * 排序在 useSkillList 里完成（调用次数 → 类别 → 最近使用 → 名称），这里只负责渲染。
 */
export function SkillList({
	items,
	activeIndex,
	indexOffset = 0,
	labels,
	filtering,
	limit,
	resolveIcon,
	onHover,
	onSelect,
}: SkillListProps): JSX.Element {
	if (items.length === 0) {
		return <SkillListEmpty filtering={filtering} labels={labels} />;
	}
	const visible = limit === undefined ? items : items.slice(0, limit);
	return (
		<div className="py-1">
			{visible.map((skill, index) => (
				<SkillListItem
					key={`${skill.type}-${skill.source}-${skill.name}`}
					skill={skill}
					index={index + indexOffset}
					active={index === activeIndex}
					icon={resolveIcon?.(skill)}
					sourceLabel={labels.sourceLabel?.(skill.source)}
					onHover={() => onHover(index)}
					onSelect={() => onSelect(skill)}
				/>
			))}
		</div>
	);
}
