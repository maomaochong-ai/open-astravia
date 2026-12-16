import { SettingsContent } from "./SettingsContent";
import { SettingsSidebar } from "./SettingsSidebar";
import type { SettingsPageModel } from "./types";

export interface SettingsPageViewProps {
	content: React.ReactNode;
	contentSurfaceRootClassName?: string;
	/** 内容自己占满内容区（内嵌插件工作区视图）。 */
	fillContent?: boolean;
	/** 内容列底部的悬浮层。 */
	overlay?: React.ReactNode;
	model: SettingsPageModel;
}

export function SettingsPageView({
	content,
	contentSurfaceRootClassName,
	fillContent = false,
	overlay,
	model,
}: SettingsPageViewProps): JSX.Element {
	return (
		<div className="relative flex min-h-0 w-full flex-1 overflow-hidden" data-settings-page>
			<SettingsSidebar model={model} />
			<SettingsContent fill={fillContent} overlay={overlay} rootClassName={contentSurfaceRootClassName}>
				{content}
			</SettingsContent>
		</div>
	);
}
