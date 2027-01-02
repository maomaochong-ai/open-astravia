/** 宿主 ButtonGroup 的官网独立实现：胶囊分段按钮，支持激活态、hover、焦点环与按压缩放。 */
export type HostButtonGroupItem = {
	key: string;
	label: string;
	/** 视觉激活态，同时映射到 aria-pressed。 */
	active?: boolean;
	title?: string;
	onClick?: () => void;
};

export function HostButtonGroup({
	items,
	ariaLabel,
	className,
	itemClassName,
}: {
	items: readonly HostButtonGroupItem[];
	ariaLabel: string;
	className?: string;
	itemClassName?: string;
}) {
	return (
		<div
			className={className ? `host-btn-group ${className}` : "host-btn-group"}
			role="group"
			aria-label={ariaLabel}
		>
			{items.map((item) => (
				<button
					key={item.key}
					type="button"
					className={
						itemClassName
							? item.active
								? `${itemClassName} is-active`
								: itemClassName
							: item.active
								? "host-btn-group__item is-active"
								: "host-btn-group__item"
					}
					aria-pressed={Boolean(item.active)}
					title={item.title ?? item.label}
					onClick={item.onClick}
				>
					{item.label}
				</button>
			))}
		</div>
	);
}
