/** 拖放里的 Astravia 插件包：交给安装舞台处理，各页面自己的拖放区都要跳过它。 */
export function isPluginPackageFile(file: Pick<File, "name">): boolean {
	return file.name.toLowerCase().endsWith(".astraviapkg");
}
