import { clampGrid } from "./commands";

export const DEXTER_PREDICT_URL = "http://127.0.0.1:8084/predict";

export interface DexterPointerInput {
	screenshotDataUrl: string;
	/** 英文视觉描述（Dexter 不读中文，目标描述由规划器以英文给出）。 */
	task: string;
	/** 规划器给出的近似中心提示（0..1000）。 */
	hint?: { x: number; y: number };
	fetchImpl?: typeof fetch;
	signal?: AbortSignal;
}

export interface DexterPointerResult {
	x: number;
	y: number;
	ms?: number;
}

const MAX_HINT_DRIFT = 0.16;

function stripDataUrlPrefix(value: string): string {
	const comma = value.indexOf(",");
	return comma >= 0 ? value.slice(comma + 1) : value;
}

/** Dexter 预测与规划器 hint 偏差过大时保留 hint，避免误点。 */
export function pickPointerTarget(
	prediction: { normX: number; normY: number; ms?: number } | null,
	hint?: { x: number; y: number },
): DexterPointerResult | null {
	if (!prediction) {
		return hint ? { x: clampGrid(hint.x), y: clampGrid(hint.y) } : null;
	}
	const predicted = {
		x: Math.round(Math.min(1000, Math.max(0, prediction.normX * 1000))),
		y: Math.round(Math.min(1000, Math.max(0, prediction.normY * 1000))),
		...(typeof prediction.ms === "number" ? { ms: prediction.ms } : {}),
	};
	if (!hint) return predicted;
	const drift = Math.hypot(prediction.normX - hint.x / 1000, prediction.normY - hint.y / 1000);
	if (drift > MAX_HINT_DRIFT) return { x: clampGrid(hint.x), y: clampGrid(hint.y) };
	return predicted;
}

/**
 * 本地 Dexter-1-0.8B 像素指针：无元素表画面的像素级点击定位，服务不可达返回 null
 * （由调用方回退到规划器 hint 坐标或判定无目标）。
 */
export async function resolvePointerWithDexter(input: DexterPointerInput): Promise<DexterPointerResult | null> {
	if (!/^data:image\/(png|jpeg|webp);base64,/i.test(input.screenshotDataUrl)) return null;
	const fetchImpl = input.fetchImpl ?? globalThis.fetch;
	if (typeof fetchImpl !== "function") return null;
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 5_000);
	const onAbort = (): void => controller.abort();
	if (input.signal) {
		if (input.signal.aborted) controller.abort();
		else input.signal.addEventListener("abort", onAbort, { once: true });
	}
	try {
		const response = await fetchImpl(DEXTER_PREDICT_URL, {
			method: "POST",
			headers: { "content-type": "application/json" },
			signal: controller.signal,
			body: JSON.stringify({
				jpegBase64: stripDataUrlPrefix(input.screenshotDataUrl),
				task: input.task,
				...(input.hint ? { cursorX: input.hint.x / 1000, cursorY: input.hint.y / 1000 } : {}),
			}),
		});
		if (!response.ok) return pickPointerTarget(null, input.hint);
		const parsed = (await response.json()) as { normX?: unknown; normY?: unknown; ms?: unknown };
		if (typeof parsed.normX !== "number" || typeof parsed.normY !== "number") {
			return pickPointerTarget(null, input.hint);
		}
		return pickPointerTarget(
			{
				normX: parsed.normX,
				normY: parsed.normY,
				...(typeof parsed.ms === "number" ? { ms: parsed.ms } : {}),
			},
			input.hint,
		);
	} catch {
		return pickPointerTarget(null, input.hint);
	} finally {
		clearTimeout(timeout);
		input.signal?.removeEventListener("abort", onAbort);
	}
}
