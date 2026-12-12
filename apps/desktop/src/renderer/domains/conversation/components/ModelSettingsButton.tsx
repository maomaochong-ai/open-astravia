import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

/**
 * 模型菜单底栏最右侧：一键进入设置页的「模型」。
 *
 * 入口和「用哪个模型」在同一次决策里，放在沙箱权限旁边不占工具栏；进入前先收起菜单，
 * 否则导航到设置页后浮层还挂在原窗口上。
 */
export function ModelSettingsButton({ onBeforeNavigate }: { readonly onBeforeNavigate: () => void }): JSX.Element {
	const { t } = useTranslation("common");
	const navigate = useNavigate();
	const label = t("modelSelect.openSettings");
	return (
		<button
			type="button"
			onClick={() => {
				onBeforeNavigate();
				void navigate({ to: "/settings/$tab", params: { tab: "models" }, search: {} });
			}}
			aria-label={label}
			title={label}
			className="no-drag inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
		>
			<span aria-hidden="true" className="icon-[solar--settings-linear] size-3.5" />
		</button>
	);
}
