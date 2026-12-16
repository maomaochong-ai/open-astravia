import { cn } from "@shared/lib/utils";

type Props = {
	avatar?: string | null;
	/** 保留字段：占位不再用首字母，但调用方仍在传。 */
	nickname?: string | null;
	username?: string | null;
	/** 尺寸/形状类，如 "h-14 w-14" */
	className?: string;
	/** 保留字段：无头像时不再渲染文字。 */
	textClassName?: string;
};

/**
 * 用户头像：有头像显示头像；无头像用**默认占位图标**（solar 线性集，与宿主其它界面同源）。
 *
 * 早先用首字母当占位，但在深色主题下 `bg-primary` 的圆面会把白字压成一块亮斑，
 * 缩到 32px 时又只剩一个看不清的字母；统一成图标后大小与配色都跟主题走。
 * `nickname` / `username` 保留在签名里：调用方都传，且将来要回退到首字母时不必改接口。
 */
export function UserAvatar({ avatar, className }: Props): JSX.Element {
	if (avatar) {
		return <img src={avatar} alt="" className={cn("rounded-full object-cover", className)} />;
	}
	return (
		<div
			className={cn(
				"flex select-none items-center justify-center rounded-full bg-accent text-muted-foreground",
				className,
			)}
			aria-hidden="true"
		>
			{/* 图标按容器比例缩放：同一个组件在 20px（列表）与 80px（账户页）都成立。 */}
			<span className="icon-[solar--user-rounded-linear] h-1/2 w-1/2" />
		</div>
	);
}
