/**
 * 插件页面入口的图标底色。插件页面没有自带底色，按 key 稳定取一个：增删插件时其余入口不跟着串色，
 * 设置侧栏展开的下级入口和「更多选项」页的卡片用同一个 key，颜色就对得上。
 * 降到六成不透明度，比设置项图标低一档饱和度，不和一级入口抢视线。
 */
const CHILD_ICON_BACKGROUNDS = [
	"bg-settings-icon-1/60",
	"bg-settings-icon-2/60",
	"bg-settings-icon-3/60",
	"bg-settings-icon-4/60",
	"bg-settings-icon-5/60",
	"bg-settings-icon-6/60",
	"bg-settings-icon-7/60",
	"bg-settings-icon-8/60",
] as const;

export function settingsChildIconBackground(key: string): string {
	let hash = 0;
	for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
	return CHILD_ICON_BACKGROUNDS[Math.abs(hash) % CHILD_ICON_BACKGROUNDS.length];
}
