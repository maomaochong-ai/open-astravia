/**
 * Command Menu 的视图契约。
 *
 * 视图层不认识“项目 / 会话 / 设置项”这些业务概念，只认识分组、行、命中区间；
 * 五个数据源的差异全部在宿主的 model 层抹平（见 desktop 的 `domains/command-menu`）。
 */

export interface CommandMenuHighlightRange {
	readonly start: number;
	readonly end: number;
}

export interface CommandMenuItemView {
	/** 稳定 id：选中态锚在它上面，而不是列表下标。 */
	readonly id: string;
	readonly title: string;
	readonly titleHighlights: readonly CommandMenuHighlightRange[];
	readonly subtitle?: string;
	readonly subtitleHighlights?: readonly CommandMenuHighlightRange[];
	/** iconify 类名，例如 `icon-[solar--folder-linear]`。 */
	readonly icon: string;
	readonly badge?: string;
	/**
	 * 会话的进行中状态：有值时行首图标换成与侧栏一致的状态图标，并在行尾显示 statusLabel。
	 */
	readonly status?: "running" | "waiting" | "unread";
	/** status 的本地化说明（「在转」「等你处理」「未读」）。 */
	readonly statusLabel?: string;
	/** 命中了但当前打不开（例如无权限的会话）：显示但禁用，不静默过滤。 */
	readonly disabled?: boolean;
	readonly disabledReason?: string;
	/** 行首的标签色点（管理会话用），按给定顺序排列；给了就替掉图标。 */
	readonly tagColors?: readonly string[];
}

export interface CommandMenuGroupView {
	readonly key: string;
	readonly label: string;
	readonly items: readonly CommandMenuItemView[];
	/** 异步源尚未收敛（目前只有会话组会用到）。 */
	readonly loading?: boolean;
	/** 超出每组上限时的提示文案，例如「还有 12 条」。 */
	readonly overflowLabel?: string;
}

export interface CommandMenuViewLabels {
	readonly placeholder: string;
	readonly empty: string;
	readonly emptyHint: string;
	readonly loading: string;
	readonly title: string;
	/** 右下角操作按钮组的无障碍名称。 */
	readonly actionsLabel: string;
	/** 左下角「新会话」按钮文案。 */
	readonly newSession: string;
	/** 上方向下选择只靠方向键，这个文案留给需要读出来的场景。 */
	readonly hintNavigate: string;
	readonly hintSelect: string;
	readonly hintClose: string;
}
