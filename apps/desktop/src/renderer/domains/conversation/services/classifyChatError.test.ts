import { describe, expect, it } from "vitest";
import { type ChatErrorKind, classifyChatError } from "./classifyChatError";

/**
 * 从 coding-agent `src/core/session/retry-controller.ts:70` / `:78` 逐字抄来的两条
 * 正则。这里不是要测 coding-agent，而是把「重试策略」与「文案分类」的一致性钉死：
 * 任一侧改了正则，下面的断言会先炸。抄的时候不要顺手改写。
 */
const RETRY_CONTROLLER_NON_RETRYABLE =
	/额度已用尽|额度不足|窗口额度|余额不足|Token Plan|insufficient.?quota|insufficient.?balance|quota.?exhausted|quota.?exceeded|out of quota|exceeded your current quota/i;
const RETRY_CONTROLLER_RETRYABLE =
	/overloaded|rate.?limit|too many requests|no capacity available|model.?capacity.?exhausted|no available accounts?|no accounts? available|account.?pool|429|500|502|503|504|service.?unavailable|server error|internal error|connection.?error|connection.?refused|other side closed|fetch failed|upstream.?connect|reset before headers|terminated|retry delay|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|EHOSTUNREACH|ENETUNREACH/i;

function isRetryableByController(text: string): boolean {
	if (RETRY_CONTROLLER_NON_RETRYABLE.test(text)) return false;
	return RETRY_CONTROLLER_RETRYABLE.test(text);
}

/** 真实出现过的错误样本：网关中文串、provider 原生 JSON、Node 网络错误。 */
const SAMPLES: ReadonlyArray<{ text: string; kind: ChatErrorKind }> = [
	// quota
	{ text: "429 Token Plan 5h 窗口额度已用尽，将于 2026-08-06 18:00 重置", kind: "quota" },
	{ text: "余额不足，请充值后重试", kind: "quota" },
	{ text: '{"error":{"type":"insufficient_quota","message":"You exceeded your current quota"}}', kind: "quota" },
	// entitlement：企业后台的模型权限 / 订阅状态限制，不是用户密钥失效
	{
		text: '403 {"code":40201,"message":"该账号尚未开通模型调用权限，请联系企业管理员在控制台开通"}',
		kind: "entitlement",
	},
	{ text: '402 {"code":40202,"message":"订阅已停用"}', kind: "entitlement" },
	// auth
	{ text: "401 Unauthorized", kind: "auth" },
	{ text: '{"error":{"type":"authentication_error","message":"invalid x-api-key"}}', kind: "auth" },
	{ text: "No API key found for provider anthropic", kind: "auth" },
	// rate_limit
	{ text: '429 {"error":{"type":"rate_limit_exceeded"}}', kind: "rate_limit" },
	{ text: '{"type":"overloaded_error","message":"Overloaded"}', kind: "rate_limit" },
	// server
	{ text: "500 Internal Server Error", kind: "server" },
	{ text: "503 Service Unavailable", kind: "server" },
	{
		text: '{"error":{"message":"No capacity available for model gpt-oss-120b-medium","details":[{"reason":"MODEL_CAPACITY_EXHAUSTED"}]}}',
		kind: "server",
	},
	{ text: "upstream connect error or disconnect/reset before headers", kind: "server" },
	// 账号池暂时分不到账号：能等，不是配额，也不是鉴权
	{ text: "AIError: No available accounts", kind: "server" },
	// network
	{ text: "TypeError: fetch failed", kind: "network" },
	{ text: "connect ECONNREFUSED 127.0.0.1:8080", kind: "network" },
	{ text: "terminated", kind: "network" },
	// 本地错误串里带着一个看起来像状态码的数字：它是端口或重试间隔，不是 5xx。
	// 这类串以前会被归成 server，界面把一次本地超时说成「服务故障」。
	{ text: "TypeError: fetch failed after 500 ms", kind: "network" },
	{ text: "connect ECONNREFUSED 127.0.0.1:5000", kind: "network" },
	{ text: "Request timed out after 500ms", kind: "network" },
	// truncated：模型撞上输出上限，自动续接也救不回来
	{
		text: "Provider reported a length stop before any visible output (reported output: 1 tokens). Automatic continuation cannot recover this.",
		kind: "truncated",
	},
	{ text: "Model response remained truncated after 3 automatic continuation attempts", kind: "truncated" },
	// unknown
	{ text: "Assistant response ended with error", kind: "unknown" },
	{ text: "", kind: "unknown" },
];

describe("classifyChatError", () => {
	for (const { text, kind } of SAMPLES) {
		it(`归类「${text.slice(0, 40) || "(空串)"}」→ ${kind}`, () => {
			expect(classifyChatError(text)).toBe(kind);
		});
	}

	it("按产品失败码分类，不看文案", () => {
		// 码由 coding-agent 声明；即使原文换了措辞、或本地化后完全不含英文，也要归对。
		expect(classifyChatError("", "coding_agent_length_stop_without_output")).toBe("truncated");
		expect(classifyChatError("本地化后的文案", "coding_agent_length_truncation_unrecoverable")).toBe("truncated");
		// 未登记的码回落文本分类，而不是一律 unknown。
		expect(classifyChatError("429 Too Many Requests", "some_unknown_code")).toBe("rate_limit");
		expect(classifyChatError("", "some_unknown_code")).toBe("unknown");
	});

	it("配额类必须与 retry-controller 的「不可重试」一致", () => {
		for (const { text, kind } of SAMPLES) {
			if (kind !== "quota") continue;
			expect(isRetryableByController(text), text).toBe(false);
		}
	});

	it("限流 / 服务端 / 网络类必须落在 retry-controller 的「可重试」里", () => {
		for (const { text, kind } of SAMPLES) {
			if (kind !== "rate_limit" && kind !== "server" && kind !== "network") continue;
			expect(isRetryableByController(text), text).toBe(true);
		}
	});
});
