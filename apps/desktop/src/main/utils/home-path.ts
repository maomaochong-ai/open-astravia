import { expandIdentityPath, type IdentityPathOptions, resolveIdentityPath } from "@astravia/ssh-transport";

export interface HomePathOptions extends IdentityPathOptions {}

/** 展开家目录写法（`~`、`%USERPROFILE%`、成对引号），不改变相对/绝对形式。 */
export function expandHomePath(raw: string, options: HomePathOptions = {}): string {
	return expandIdentityPath(raw, options);
}

/** 展开家目录写法后解析为绝对路径；规则与 `ssh -i` 共用同一份实现。 */
export function resolveHomePath(raw: string, options: HomePathOptions = {}): string {
	return resolveIdentityPath(raw, options);
}
