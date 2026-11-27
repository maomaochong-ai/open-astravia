import type { JSX, ReactNode } from "react";

export interface SettingsMenuActionButtonProps {
	children: ReactNode;
	icon: string;
	/** 未读数：0 / 不传时不显示角标。 */
	badge?: number;
	onClick: () => void;
}

export function SettingsMenuActionButton({
	children,
	icon,
	badge,
	onClick,
}: SettingsMenuActionButtonProps): JSX.Element {
	return (
		<button
			type="button"
			onClick={onClick}
			className="flex w-full items-center gap-2 rounded-md px-2 py-[5px] text-[12px] font-medium text-foreground transition-colors hover:bg-accent"
		>
			<span className={`${icon} h-3.5 w-3.5`} />
			{children}
			{badge && badge > 0 ? (
				<span className="ml-auto flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[9px] font-semibold leading-none text-white tabular-nums">
					{badge > 99 ? "99+" : badge}
				</span>
			) : null}
			{children}
		</button>
	);
}
