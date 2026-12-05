/**
 * 字体偏好只有一个位置，选定后全局生效：界面控件、会话正文、代码块、diff、终端与代码编辑器
 * 都跟随同一个字族。`--font-sans` 与 `--font-mono` 同时写同一份字体栈，不再分「界面字体」
 * 与「代码字体」两个角色；`--font-content` 在样式表里指向 `--font-sans`，也不需要第二份选择。
 *
 * 只换字体栈，不改字号、行高与间距，所以切换字体不会牵动任何布局。主题（色彩）不设置这些
 * 令牌，主题切换不会顶掉用户选择。
 *
 */
export type UiFontFamily =
	| "system"
	| "sans"
	| "humanist"
	| "geometric"
	| "rounded"
	| "serif"
	| "reading"
	| "song"
	| "kai"
	| "hei"
	| "mono"
	| "mono-code";

export const FONT_STORAGE_KEY = "astravia-font";
/** 上一版允许手填自定义字体栈，这个键只剩清理用途。 */
const LEGACY_CUSTOM_FONT_STORAGE_KEY = "astravia-custom-font";

/** 上一版把字体拆成「界面 / 代码」两档，只为迁移旧数据保留，不再读写。 */
const LEGACY_UI_FONT_STORAGE_KEY = "astravia-ui-font";
const LEGACY_CODE_FONT_STORAGE_KEY = "astravia-code-font";
/** 更早还有独立的「消息正文」档位。 */
const LEGACY_CONTENT_FONT_STORAGE_KEY = "astravia-content-font";
const LEGACY_CONTENT_FONT_TOKEN = "--font-content";

export const DEFAULT_FONT: UiFontFamily = "system";

/**
 * 代码块、diff、终端与代码编辑器共用的等宽回退栈。
 *
 * 与 `--font-sans` 分开写：全局字体只有一个档位，但选到宋体 / 楷体这类比例字体时，
 * 代码块若跟着换字族就会出现两种字体（比例字体的中文行距、代码列对齐全乱），
 * 而终端本来就必须等宽。所以 `--font-sans` 跟用户选择，`--font-mono` 永远是等宽栈。
 *
 * 顺序按「真的等宽」排：Windows 没有 SF Mono / Fira Code，会把字体求值继续往下走，
 * 若中文回退（雅黑、苹方）排在前面就会被选中——它们是比例字体，xterm 按它量字符宽，
 * 屏幕上就是字距散开。中文回退只放在最后兵底，且它之前已用各平台自带的等宽字体占位。
 */
export const MONO_FALLBACK_STACK =
	'ui-monospace, "SF Mono", "Cascadia Mono", "Cascadia Code", Consolas, "JetBrains Mono", "Fira Code", Menlo, Monaco, "Courier New", monospace';

/** 这些档位本身就是等宽字体，代码块与终端可以直接跟随。 */
export const MONOSPACE_FONT_FAMILIES: ReadonlySet<UiFontFamily> = new Set<UiFontFamily>(["mono", "mono-code"]);
/**
 * `--font-mono` 该写哪份栈。
 *
 * 等宽档（mono / mono-code）用它自己的字族；其余档位——包括 system——一律回落到
 * {@link MONO_FALLBACK_STACK}。这样代码块、diff、终端在用户选了宋体 / 楷体之后
 * 仍然是等宽排列，不会因为跟随比例字体而出现字符列错位、中文行距忽宽忽窄。
 */
export function monoFontStack(family: UiFontFamily): string {
	if (family === "system" || !MONOSPACE_FONT_FAMILIES.has(family)) return MONO_FALLBACK_STACK;
	return FONT_STACKS[family as Exclude<UiFontFamily, "system">] ?? MONO_FALLBACK_STACK;
}

/**
 * 每一档的字体栈。system 用 null 表示「不写内联变量」，把令牌交还给 styles.css 的默认值，
 * 这样系统 UI 字体的优先级仍由样式表那一处决定。每档都带中文回退，避免中文落到异形字形。
 */
const FONT_STACKS: Record<Exclude<UiFontFamily, "system">, string> = {
	sans: '"Helvetica Neue", Helvetica, Arial, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
	humanist:
		'Seravek, Optima, Candara, "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
	geometric:
		'"Avenir Next", Avenir, "Century Gothic", Futura, "Trebuchet MS", "PingFang SC", "Microsoft YaHei", sans-serif',
	rounded:
		'"SF Pro Rounded", ui-rounded, "Segoe UI Variable Display", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
	serif: 'Georgia, "Times New Roman", "Songti SC", "Noto Serif SC", "SimSun", serif',
	reading:
		'Charter, "Iowan Old Style", Palatino, "Book Antiqua", Georgia, "Songti SC", "Noto Serif SC", "SimSun", serif',
	song: '"Songti SC", "Noto Serif SC", "Source Han Serif SC", "SimSun", "Microsoft YaHei", serif',
	kai: '"Kaiti SC", "STKaiti", "KaiTi", "Songti SC", "Noto Serif SC", serif',
	hei: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", "Source Han Sans SC", sans-serif',
	mono: '"SF Mono", "JetBrains Mono", Menlo, Consolas, "Cascadia Mono", "PingFang SC", monospace',
	"mono-code": '"JetBrains Mono", "Cascadia Code", "Fira Code", "SF Mono", Menlo, Consolas, monospace',
};

const FONT_FAMILIES = Object.keys(FONT_STACKS) as Array<Exclude<UiFontFamily, "system">>;

export function isUiFontFamily(value: string | null | undefined): value is UiFontFamily {
	if (value === "system") return true;
	return FONT_FAMILIES.includes(value as Exclude<UiFontFamily, "system">);
}

export function getStoredFont(): UiFontFamily {
	const stored = localStorage.getItem(FONT_STORAGE_KEY);
	if (isUiFontFamily(stored)) return stored;
	// 迁移：上一版只存了界面字体，就用它作为唯一字体；没有则用默认。
	const legacy = localStorage.getItem(LEGACY_UI_FONT_STORAGE_KEY);
	return isUiFontFamily(legacy) ? legacy : DEFAULT_FONT;
}

function writeStack(root: HTMLElement, token: string, stack: string | null): void {
	if (stack === null) {
		root.style.removeProperty(token);
		return;
	}
	root.style.setProperty(token, stack);
}

/** 档位对应的字体栈；system 返回 null，把令牌交还样式表里的默认值。 */
export function fontStack(family: UiFontFamily): string | null {
	if (family === "system") return null;
	return FONT_STACKS[family];
}
export function applyFont(family: UiFontFamily): void {
	const root = document.documentElement;
	root.dataset.font = family;
	// 两个令牌分开写：界面跟用户选的字族，代码与终端始终是等宽栈。
	writeStack(root, "--font-sans", fontStack(family));
	writeStack(root, "--font-mono", monoFontStack(family));
}

/** 只应用已存的值；启动时调一次。旧键在这里就地迁移到新键，之后不再参与读取。 */
export function applyStoredFont(): void {
	dropLegacyFontState();
	const family = getStoredFont();
	localStorage.setItem(FONT_STORAGE_KEY, family);
	clearLegacyFontKeys();
	applyFont(family);
}

export function setStoredFont(family: UiFontFamily): void {
	localStorage.setItem(FONT_STORAGE_KEY, family);
	clearLegacyFontKeys();
	applyFont(family);
}

/**
 * 其他窗口（快捷面板、吉祥物、引导向导）跟随主窗口的字体：这些入口没有自己的设置页，
 * 主窗口改字体只写了自己的根节点，同源 `storage` 事件是唯一的跨窗口通道。
 * 返回取消监听的函数。
 */
export function watchStoredFont(): () => void {
	const handler = (event: StorageEvent): void => {
		if (event.key !== FONT_STORAGE_KEY) return;
		applyFont(getStoredFont());
	};
	window.addEventListener("storage", handler);
	return () => window.removeEventListener("storage", handler);
}

/**
 * 旧版本会把「消息字体」写成内联 `--font-content`，也会把「代码字体」单独写成 `--font-mono`。
 * 前者会盖住「跟随界面字体」，后者会盖住新写入的字体栈，启动时一并清掉。
 */
function dropLegacyFontState(): void {
	const root = document.documentElement;
	root.style.removeProperty(LEGACY_CONTENT_FONT_TOKEN);
	delete root.dataset.contentFont;
	delete root.dataset.uiFont;
	delete root.dataset.codeFont;
	localStorage.removeItem(LEGACY_CONTENT_FONT_STORAGE_KEY);
	localStorage.removeItem(LEGACY_CUSTOM_FONT_STORAGE_KEY);
}

function clearLegacyFontKeys(): void {
	localStorage.removeItem(LEGACY_UI_FONT_STORAGE_KEY);
	localStorage.removeItem(LEGACY_CODE_FONT_STORAGE_KEY);
}
