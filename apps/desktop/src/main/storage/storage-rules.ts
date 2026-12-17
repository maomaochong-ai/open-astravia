/** 扫描（worker）与删除前复核（主进程）共用的判定规则，只维护这一份。 */

/** 待删内容先整体改名到这里再删，中途退出也不会留下半个 node_modules。 */
export const STORAGE_STAGING_DIR = ".storage-cleanup";

/** 删除 worktree 时先改名成 `.<名字><标记><时间>` 挪开，再在后台删文件；中途退出会留下它。 */
export const WORKTREE_TRASH_MARK = ".astravia-removing-";

/** 锁文件 → 还原命令。 */
export const DEPENDENCY_LOCKFILES: readonly (readonly [file: string, command: string])[] = [
	["package-lock.json", "npm ci"],
	["npm-shrinkwrap.json", "npm ci"],
	["pnpm-lock.yaml", "pnpm install --frozen-lockfile"],
	["yarn.lock", "yarn install"],
	["bun.lock", "bun install --frozen-lockfile"],
	["bun.lockb", "bun install --frozen-lockfile"],
];

export const BUILD_MANIFESTS = [
	"package.json",
	"Cargo.toml",
	"pom.xml",
	"build.gradle",
	"build.gradle.kts",
	"pyproject.toml",
];

/** 不含 `out`：渲染类项目习惯把成品放在那里，那是用户要的结果而不是中间产物。 */
export const BUILD_OUTPUT_NAMES: ReadonlySet<string> = new Set([
	"dist",
	"build",
	"target",
	".next",
	".nuxt",
	".turbo",
	".parcel-cache",
	"coverage",
]);

/** 数据库、密钥、环境配置、嵌套版本库：出现任何一个，整个目录都不算可再生产物。 */
const SENSITIVE_NAME =
	/^(\.env(\..*)?|\.git|id_(rsa|ed25519|ecdsa)|.*\.(db|sqlite3?|key|pem|p12|pfx|keystore|jks|env)([-.](wal|shm|journal))?)$/i;

export function hasSensitiveName(name: string): boolean {
	return SENSITIVE_NAME.test(name);
}
