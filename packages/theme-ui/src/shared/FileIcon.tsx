import { cn } from "@astravia-org/ui/utils";
import type { JSX } from "react";
import { getFileIcon } from "./fileIcons";
import { useFileIconThemeId } from "./FileIconThemeContext";

export interface FileIconProps {
	/** 文件名或路径，按扩展名和常见文件名取图标。 */
	readonly name: string;
	/** 目录图标；缺省为文件。 */
	readonly directory?: boolean;
	/** 尺寸等追加类名；缺省 14px，与文件面板一行的图标一样大。 */
	readonly className?: string;
}

/** 文件面板同一套文件类型图标，按名字取当前图标主题的图标。 */
export function FileIcon({ name, directory = false, className }: FileIconProps): JSX.Element {
	const themeId = useFileIconThemeId();
	const base = name.slice(name.replace(/\\/g, "/").lastIndexOf("/") + 1);
	return <span aria-hidden className={cn(getFileIcon(base, directory, false, themeId), "h-3.5 w-3.5 shrink-0", className)} />;
}
