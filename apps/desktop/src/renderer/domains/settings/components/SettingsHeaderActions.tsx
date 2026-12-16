import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { chromeButtonGroupVariant } from "@astravia-org/theme-ui/shared";

/**
 * 设置页顶栏的按钮组：返回 / 搜索 / 退出登录。
 *
 * 抽成纯展示组件（受控 props）而不是在 `useSettingsPageModel` 里内联 JSX：
 * 顶栏插槽是 ReactNode，只能整块塞进 atom，行为根本没法在没有路由上下文时测；
 * 抽出来后「点退出登录是否真的触发登出」可以在组件层直接断言。
 *
 * 三颗按钮都用 `ButtonGroupItem`（无边框），hover 底色由按钮组统一给，
 * 和「设置页顶部的搜索按钮」是同一套视觉。
 */
export interface SettingsHeaderActionsProps {
	readonly labels: {
		readonly back: string;
		readonly search: string;
		readonly logout: string;
		/** 退出登录的 title/说明（比标签长，用于 hover 提示）。 */
		readonly logoutHint: string;
	};
	readonly onBack: () => void;
	readonly onSearch: () => void;
	/** 未登录时传 undefined：按钮不渲染。 */
	readonly onLogout?: (() => void) | undefined;
}

export function SettingsHeaderActions({ labels, onBack, onSearch, onLogout }: SettingsHeaderActionsProps): JSX.Element {
	return (
		<ButtonGroup blur={false} variant={chromeButtonGroupVariant()} className="no-drag">
			<ButtonGroupItem
				aria-label={labels.back}
				title={labels.back}
				icon={<span aria-hidden="true" className="icon-[solar--alt-arrow-left-linear] size-4" />}
				onClick={onBack}
			/>
			<ButtonGroupItem
				aria-label={labels.search}
				title={labels.search}
				icon={<span aria-hidden="true" className="icon-[solar--magnifer-linear] size-4" />}
				onClick={onSearch}
			/>
			{onLogout === undefined ? null : (
				<ButtonGroupItem
					aria-label={labels.logout}
					title={labels.logoutHint}
					icon={<span aria-hidden="true" className="icon-[solar--logout-3-linear] size-4" />}
					onClick={onLogout}
				/>
			)}
		</ButtonGroup>
	);
}
