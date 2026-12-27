import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@astravia-org/ui";
import { CheckIcon, ChevronIcon } from "./icons";
import { IDLE_ACTION } from "./MessageComposer";

export interface CommitActionExtra {
	id: string;
	label: string;
	onSelect: () => void;
	disabled?: boolean;
}

/**
 * 「提交」：一颗主键 + 紧贴的下拉，都是宿主的 Button。
 *
 * 面板与顶栏气泡共用同一个组件，而不是各写一遍同一串 class——两处的按钮必须长得一模一样，
 * 复制粘贴只会在下一次改动时悄悄分叉。主键负责最常做的事（无暂存时连「全部暂存」一起做），
 * 下拉装其余提交方式（提交并推送、修补上次提交……）。
 */
export function CommitActionRow({
	label,
	moreLabel,
	canCommit,
	busy = false,
	disabledReason,
	extras,
	onCommit,
}: {
	/** 主键文案。 */
	label: string;
	/** 下拉键的悬浮提示与无障碍名称。 */
	moreLabel: string;
	canCommit: boolean;
	/** 有操作正在进行：下拉先关掉，避免连点造成两次提交。 */
	busy?: boolean;
	/** 主键不可用的原因，作为悬浮提示。 */
	disabledReason?: string | null;
	extras: readonly CommitActionExtra[];
	onCommit: () => void;
}): JSX.Element {
	// 底色画在外层，两半都透明：能不能提交，看起来都是完整的一颗按钮，中间不会裂开。
	// 宿主 Button 自带的底色、圆角、边框优先级高于插件，要 ! 才盖得过。
	const half = `border-0! bg-transparent! text-inherit! opacity-100! ${canCommit ? "hover:bg-background/10!" : "hover:bg-foreground/[0.06]!"}`;

	return (
		<div className={`flex w-full min-w-0 items-stretch overflow-hidden rounded-lg transition-colors ${canCommit ? "bg-foreground text-background" : IDLE_ACTION}`}>
			<Button
				type="button"
				variant="ghost"
				disabled={!canCommit}
				title={disabledReason ?? undefined}
				onClick={onCommit}
				className={`min-w-0 flex-1 rounded-r-none! text-[12.5px] ${half}`}
			>
				<CheckIcon className="size-3.5" />
				<span className="truncate">{label}</span>
			</Button>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						type="button"
						variant="ghost"
						size="icon"
						disabled={busy}
						title={moreLabel}
						aria-label={moreLabel}
						// 两半之间一条不顶边的细线。
						className={`relative rounded-l-none! before:absolute before:inset-y-2 before:left-0 before:w-px before:bg-current before:opacity-25 ${half}`}
					>
						<ChevronIcon className="size-3.5" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" data-astravia-plugin-root="git">
					{extras.map((extra) => (
						<DropdownMenuItem key={extra.id} disabled={extra.disabled} onSelect={extra.onSelect}>
							{extra.label}
						</DropdownMenuItem>
					))}
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}
