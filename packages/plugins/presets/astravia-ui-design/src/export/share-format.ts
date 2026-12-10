/**
 * 分享包的扩展名。
 *
 * 工作态从 v2 起是 `x.astd/` **目录**（ADR-0066），分享包仍是单个 zip 文件，
 * 两者不能再共用 `.astd`：同一个扩展名一半是目录一半是文件，文件树、系统关联和
 * 「双击会发生什么」全都说不清。历史上导出的 `-share.astd` 仍能被导入（读取端按
 * 内容嗅探，见 AstraviaDesignPreview）。
 */
export const SHARE_EXTENSION = "astravia-design-share";

/**
 * 能被当作分享包打开的扩展名：新的 `.astravia-design-share`，以及先前的
 * `.astravia-designz`（上一版导出用的名字，留着免用户手里的包打不开）和历史
 * 导出的 `.astd` zip。
 */
export const SHARE_PREVIEW_EXTENSIONS = [SHARE_EXTENSION, "astravia-designz", "astravia-design"] as const;
