import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/**
 * 安装标识：这台机器上的**稳定 UUID**，第一次需要时生成并落盘，之后不变。
 *
 * 为什么不复用 `hostnameDerivedDeviceId()`（remote-control 那个 `desktop-{hostname}`）：
 * 主机名会重名（公司统一镜像）、会被用户随手改（`DESKTOP-8F3K2` → `MacBook`），
 * 拿它当审计主键意味着「两台机器的登录记录会合并、一台机器的记录会分裂」。
 *
 * 它只用于**展示与关联**，不是授权凭据：服务端拿它区分「哪台设备」，
 * 判定仍看会话状态与席位（见 enterprise-admin 的 ADR-0003）。
 */

interface StoredDevice {
	readonly version: 1;
	readonly installationId: string;
	readonly createdAt: string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function deviceFilePath(): string {
	const home = process.env.ASTRAVIA_HOME?.trim() || join(homedir(), ".astravia");
	return join(home, "device.json");
}

/**
 * 读取安装标识；文件不存在/不可解析/内容非法时生成新的并写回。
 *
 * 不做进程内缓存：它只在发起登录与上报时读一次，缓存只会引入「测试之间互相污染」。
 */
export function readOrCreateInstallationId(): string {
	const path = deviceFilePath();
	const existing = readStored(path);
	if (existing !== null) return existing.installationId;

	const installationId = randomUUID();
	writeStored(path, { version: 1, installationId, createdAt: new Date().toISOString() });
	return installationId;
}

function readStored(path: string): StoredDevice | null {
	if (!existsSync(path)) return null;
	try {
		const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
		if (typeof parsed !== "object" || parsed === null) return null;
		const record = parsed as Record<string, unknown>;
		const id = record.installationId;
		if (record.version !== 1 || typeof id !== "string" || !UUID_PATTERN.test(id)) return null;
		return { version: 1, installationId: id, createdAt: String(record.createdAt ?? "") };
	} catch {
		return null;
	}
}

/**
 * 写盘失败只记日志不抛：设备标识拿不到不该连累登录，服务端对缺字段是降级而非拒绝
 * （授权 URL 少一个参数，后台的设备列显示「未知设备」）。
 */
function writeStored(path: string, value: StoredDevice): void {
	try {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, `${JSON.stringify(value, null, "\t")}\n`, { mode: 0o600 });
		// 文件已存在时 mode 不生效，显式收紧一次（Windows 上是空操作）。
		chmodSync(path, 0o600);
	} catch (error) {
		console.warn("[device] 无法写入安装标识，本次将使用一次性标识:", error);
	}
}
