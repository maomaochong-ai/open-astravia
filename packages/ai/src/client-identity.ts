/**
 * 宿主级的客户端标识，用于在模型请求里报出自己是谁（目前是 OpenCode 的 User-Agent）。
 *
 * 和 `provider-fetch.ts` 同理：模型请求的调用点散落各处，版本号由宿主在启动时登记一次。
 * 没登记时（CLI、测试）只报产品名，不编造版本号。
 */

const CLIENT_NAME = "Astravia";

let clientVersion: string | undefined;

/** 登记宿主版本号；传 `undefined` 或空串清除。 */
export function setClientVersion(version: string | undefined): void {
	clientVersion = version?.trim() || undefined;
}

export function getClientUserAgent(): string {
	return clientVersion ? `${CLIENT_NAME}/${clientVersion}` : CLIENT_NAME;
}
