import type { AbilityType } from "@shared/lib/api";
import {
	Button,
	ButtonGroup,
	ButtonGroupItem,
	cn,
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@astravia-org/ui";
import { useTranslation } from "react-i18next";
import { type AbilityFilter, type AbilityProvenanceFilter, EMPTY_ABILITY_FILTER } from "../types";

const TYPE_ORDER: AbilityType[] = ["skill", "mcp", "plugin", "bundle"];
const PROVENANCE_ORDER: AbilityProvenanceFilter[] = ["all", "market", "community", "builtin"];

/** 生效中的筛选项数；按钮用它提示「列表被筛过」，否则面板一关用户会以为能力丢了。 */
export function countActiveAbilityFilters(filter: AbilityFilter): number {
	return filter.types.length + (filter.provenance === "all" ? 0 : 1);
}

/** 能力列表筛选：平时只是一个图标按钮，点开后按来源（仅「公开」，单选）与类型（多选）筛选。 */
export function AbilityFilterMenu({
	filter,
	counts,
	showProvenance,
	onChange,
}: {
	filter: AbilityFilter;
	/** 各类型在当前分区与搜索下的数量，不受类型筛选本身影响。 */
	counts: Record<AbilityType, number>;
	/** 「个人」分区没有来源维度，隐藏该组。 */
	showProvenance: boolean;
	onChange: (filter: AbilityFilter) => void;
}): JSX.Element {
	const { t } = useTranslation("abilities");
	const activeCount = countActiveAbilityFilters(filter);

	const toggleType = (type: AbilityType) => {
		const types = filter.types.includes(type)
			? filter.types.filter((current) => current !== type)
			: [...filter.types, type];
		onChange({ ...filter, types });
	};

	// 筛选常要连着改几项，勾选后菜单不收起。
	const keepOpen = (event: Event) => event.preventDefault();

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					type="button"
					variant="ghost"
					size="sm"
					aria-label={t("filter.trigger")}
					title={t("filter.trigger")}
					className={cn(activeCount > 0 ? "text-foreground" : "text-muted-foreground/60")}
				>
					<span className="icon-[solar--filter-linear] h-3.5 w-3.5" />
					{activeCount > 0 && <span className="text-[11px] tabular-nums">{activeCount}</span>}
				</Button>
			</DropdownMenuTrigger>
<DropdownMenuContent align="end" className="w-auto min-w-48">
				{showProvenance && (
					<DropdownMenuRadioGroup
						aria-label={t("filter.provenance")}
						value={filter.provenance}
						onValueChange={(value) => onChange({ ...filter, provenance: value as AbilityProvenanceFilter })}
					>
						{/* 菜单自己已有背景模糊，按钮组不再叠一层。 */}
						<ButtonGroup role="presentation" blur={false} className="m-1 flex">
							{PROVENANCE_ORDER.map((provenance) => (
								<DropdownMenuRadioItem key={provenance} asChild value={provenance} onSelect={keepOpen}>
									{/* 选中态由单选项的 aria-checked 表达，不再重复报「按下」。 */}
									<ButtonGroupItem
										active={filter.provenance === provenance}
										aria-pressed={undefined}
										label={t(`filter.provenanceOption.${provenance}`)}
										className="h-6 min-w-0 flex-auto px-2 text-[12px] focus-visible:ring-0 data-highlighted:bg-foreground/[0.07] data-[active]:data-highlighted:bg-foreground/[0.1]"
									/>
								</DropdownMenuRadioItem>
							))}
						</ButtonGroup>
					</DropdownMenuRadioGroup>
				)}
				<DropdownMenuLabel>{t("filter.type")}</DropdownMenuLabel>
				{TYPE_ORDER.map((type) => {
					const checked = filter.types.includes(type);
					return (
						<DropdownMenuCheckboxItem
							key={type}
							checked={checked}
							disabled={counts[type] === 0 && !checked}
							onCheckedChange={() => toggleType(type)}
							onSelect={keepOpen}
							trailing={counts[type]}
						>
							{t(`type.${type}`)}
						</DropdownMenuCheckboxItem>
					);
				})}
				<DropdownMenuSeparator />
				<DropdownMenuItem disabled={activeCount === 0} onSelect={() => onChange(EMPTY_ABILITY_FILTER)}>
					{t("filter.reset")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
