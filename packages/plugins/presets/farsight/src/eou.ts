import type { PluginNetworkApi } from "@astravia-org/plugin-sdk";

/**
 * 本地停顿/断句启发式：当本地 EOU（LiveKit）服务不可用时，
 * 用连接词与尾标点判断一句话是否显然没说完，先把转写片段暂存，等下一段再合并提交。
 */

const INCOMPLETE_ENDINGS =
	/(?:然后|并且|而且|但是|不过|所以|因为|接着|顺便|还有|以及|把|让|给|跟|和|与|对的|就是|那个|这个|一下|的|地|得|个|呃|嗯)[,，、\s]*$/;
const TRAILING_PUNCTUATION = /[,，、;；:：]$/;

export function isLocallyIncomplete(text: string): boolean {
	const trimmed = text.trim();
	if (!trimmed) return true;
	if (TRAILING_PUNCTUATION.test(trimmed)) return true;
	if (INCOMPLETE_ENDINGS.test(trimmed)) return true;
	return false;
}

export const LIVEKIT_EOU_URL = "http://127.0.0.1:8085/eou";

let managedEouBaseUrl: string | null = null;
let liveKitEouNetwork: PluginNetworkApi | null = null;

/** 由插件入口注入宿主网络代理，绕过渲染进程跨端口 CORS 限制。 */
export function setLiveKitEouNetwork(network: PluginNetworkApi | null): void {
	liveKitEouNetwork = network;
}

/** 记录受管 EOU 服务的动态回环地址；传 null 回到默认 8085 外部服务。 */
export function setLiveKitEouBaseUrl(baseUrl: string | null): void {
	managedEouBaseUrl = baseUrl;
}

function currentEouUrl(): string {
	if (!managedEouBaseUrl) return LIVEKIT_EOU_URL;
	return `${managedEouBaseUrl.replace(/\/+$/, "")}/eou`;
}

export interface LiveKitEouResult {
	probability: number;
	threshold: number;
	complete: boolean;
	ms: number;
}

/** 本地 LiveKit turn-detector（14 语种）EOU 概率；服务不可达返回 null。 */
function parseEouResult(body: Partial<LiveKitEouResult> | null | undefined): LiveKitEouResult | null {
	if (!body || typeof body.complete !== "boolean") return null;
	return {
		probability: typeof body.probability === "number" ? body.probability : 0,
		threshold: typeof body.threshold === "number" ? body.threshold : 0.5,
		complete: body.complete,
		ms: typeof body.ms === "number" ? body.ms : 0,
	};
}

export async function probeLiveKitEou(
	text: string,
	history: readonly { role: "user" | "assistant"; text: string }[] = [],
	fetchImpl: typeof fetch = globalThis.fetch,
	timeoutMs = 800,
): Promise<LiveKitEouResult | null> {
	if (liveKitEouNetwork) {
		try {
			const response = await liveKitEouNetwork.request<Partial<LiveKitEouResult>>({
				url: currentEouUrl(),
				method: "POST",
				headers: { "content-type": "application/json" },
				body: { type: "json", value: { text, history: history.slice(-2), lang: "zh" } },
				responseType: "json",
				timeoutMs,
			});
			if (response.ok) return parseEouResult(response.body);
		} catch {
			// 宿主代理不可用时回退直接请求或本地启发式。
		}
	}
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetchImpl(currentEouUrl(), {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ text, history: history.slice(-2), lang: "zh" }),
			signal: controller.signal,
		});
		if (!response.ok) return null;
		return parseEouResult((await response.json()) as Partial<LiveKitEouResult>);
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}

/** 断句决策：优先本地 EOU 服务；不可达时退回尾标点/连接词启发式。 */
export async function decideTurnComplete(
	text: string,
	history: readonly { role: "user" | "assistant"; text: string }[] = [],
	fetchImpl: typeof fetch = globalThis.fetch,
): Promise<boolean> {
	const result = await probeLiveKitEou(text, history, fetchImpl);
	if (result) return result.complete;
	return !isLocallyIncomplete(text);
}

/** 合并两段转写：英文之间补空格，中文直接相连。 */
export function mergeTranscript(previous: string, next: string): string {
	const left = previous.trim();
	const right = next.trim();
	if (!left) return right;
	if (!right) return left;
	const leftIsLatin = /[A-Za-z0-9]$/.test(left);
	const rightIsLatin = /^[A-Za-z0-9]/.test(right);
	return `${left}${leftIsLatin && rightIsLatin ? " " : ""}${right}`;
}
