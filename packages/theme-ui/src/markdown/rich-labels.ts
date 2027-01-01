import type { FileLinkMenuLabels } from "./FileLinkBadge";
import type { UrlLinkMenuLabels } from "./UrlLinkBadge";

export interface RichContentLabels {
	preview: string;
	source: string;
	run: string;
	stop: string;
	waiting: string;
	paused: string;
	tooLarge: string;
	failed: string;
	staticHtml: string;
	running: string;
	svg: string;
	html: string;
	loading?: string;
	retry?: string;
	enlarge?: string;
	save?: string;
	diagram?: string;
	imageFailed?: string;
	actionFailed?: string;
	/** 复制图片按钮：复制完成后换成这一句作为无障碍名。 */
	copyImage?: string;
}

export const defaultRichContentLabels: RichContentLabels = {
	preview: "Preview",
	source: "Source",
	run: "Run JavaScript",
	stop: "Stop",
	waiting: "Preview will appear when generation finishes.",
	paused: "Preview paused. Run again to restart the page.",
	tooLarge: "This content is too large to preview. You can still view and copy its source.",
	copyImage: "Copy image",
	failed: "Could not render this content. Its source is shown instead.",
	staticHtml:
		"Inline preview runs inline scripts; external resources are blocked. Use the separate window for a larger interactive view.",
	running: "Interactive preview. Automatically stops after 30 seconds.",
	svg: "SVG preview",
	html: "HTML preview",
	loading: "Loading preview…",
	retry: "Retry",
	enlarge: "Enlarge",
	save: "Save",
	diagram: "Diagram",
	imageFailed: "Could not load image.",
	actionFailed: "Could not complete this action. Try again.",
};

export interface MarkdownLabels {
	copy: string;
	copied: string;
	/** 文件徽标右键菜单文案；缺省时不出菜单。 */
	fileLink?: FileLinkMenuLabels;
	/** 网址徽标的右键菜单：默认方式 / 另一种方式 / 复制链接。 */
	urlLink?: UrlLinkMenuLabels;
	rich?: RichContentLabels;
}
