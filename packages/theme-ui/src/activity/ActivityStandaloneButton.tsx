import type { JSX } from "react";

export interface ActivityStandaloneButtonProps {
	readonly label: string;
	readonly onClick: () => void;
}

/** 活动面板标签栏上「添加」左侧、进入独立模式的按钮，常驻显示。 */
export function ActivityStandaloneButton({ label, onClick }: ActivityStandaloneButtonProps): JSX.Element {
	return (
		<button
			type="button"
			title={label}
			aria-label={label}
			onClick={onClick}
			className="mb-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors last:mr-5 hover:bg-muted hover:text-foreground"
		>
			<span aria-hidden className="icon-[solar--full-screen-linear] h-4 w-4" />
		</button>
	);
}
