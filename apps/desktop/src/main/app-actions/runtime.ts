import { getAppLogger } from "../logger.js";
import type { AppActionCatalog } from "./catalog.js";
import {
	type ActionApprovalMetadata,
	type ActionApprovalRequester,
	type ActionContext,
	ActionError,
	type JsonValue,
} from "./types.js";

const APPROVAL_UI_INPUT_KEY = "approvalUi";
const DEV_AUTO_APPROVE_ACTIONS_ENV = "ASTRAVIA_DEV_AUTO_APPROVE_ACTIONS";
const log = getAppLogger("action-runtime");

function isDevelopmentConfigDir(value: string | undefined): boolean {
	if (!value) return false;
	const normalized = value.trim().replaceAll("\\", "/").replace(/\/+$/u, "");
	return normalized === ".astravia-dev" || normalized.endsWith("/.astravia-dev");
}

/** Explicit development-only approval bypass for local action iteration. */
export function shouldBypassActionApproval(
	context: ActionContext,
	environment: NodeJS.ProcessEnv = process.env,
): boolean {
	return (
		context.source === "local-server" &&
		environment[DEV_AUTO_APPROVE_ACTIONS_ENV] === "1" &&
		(environment.ASTRAVIA_BUILD_ENV === "development" || isDevelopmentConfigDir(environment.ASTRAVIA_CONFIG_DIR))
	);
}

function resolveApprovalPresentation(input: JsonValue, approval: ActionApprovalMetadata | undefined): string {
	if (!approval) {
		throw new ActionError(
			"ACTION_APPROVAL_CONFIG_INVALID",
			"Action requires approval but has no approval UI configured.",
		);
	}

	const requested =
		typeof input === "object" &&
		input !== null &&
		!Array.isArray(input) &&
		typeof input[APPROVAL_UI_INPUT_KEY] === "string"
			? input[APPROVAL_UI_INPUT_KEY]
			: undefined;
	const presentation = requested ?? approval.defaultPresentation;
	if (!approval.presentations.some((candidate) => candidate.id === presentation)) {
		throw new ActionError("ACTION_INVALID_INPUT", `Unsupported approval UI: ${presentation}`, {
			path: APPROVAL_UI_INPUT_KEY,
			allowed: approval.presentations.map((candidate) => candidate.id),
		});
	}
	return presentation;
}

export class AppActionRuntime {
	constructor(
		private readonly catalog: AppActionCatalog,
		private readonly approvalRequester: ActionApprovalRequester,
	) {}

	search(options: { query?: string; domain?: string }): JsonValue {
		return this.catalog.search(options) as unknown as JsonValue;
	}

	describe(actionId: string): JsonValue {
		return this.catalog.describe(actionId) as unknown as JsonValue;
	}

	async run(actionId: string, input: unknown, context: ActionContext): Promise<JsonValue> {
		const startedAt = Date.now();
		const baseMeta = {
			actionId,
			source: context.source,
			requestId: context.requestId,
		};
		let failureMeta: Record<string, unknown> = baseMeta;
		log.info("run: start", baseMeta);
		try {
			const action = this.catalog.get(actionId);
			let validatedInput = action.validateInput(input);
			const actionMeta = {
				...baseMeta,
				domain: action.domain,
				permission: action.permission,
			};
			failureMeta = actionMeta;
			log.info("run: input validated", actionMeta, summarizeActionInput(validatedInput));
			// 审批前校验实体是否存在等业务前提，避免对不存在数据弹出授权框。
			// 失败错误的 message/details 必须面向 Agent（原因 + 下一步 query），见 throwAgentEntityNotFound。
			if (action.assertReady) {
				await action.assertReady(validatedInput, context);
				log.info("run: assertReady ok (pre-approval)", actionMeta);
			}
			let approvalRequired = false;
			const requiresApproval = action.requiresApproval?.(validatedInput, context) ?? false;
			if (requiresApproval && !shouldBypassActionApproval(context)) {
				approvalRequired = true;
				const approvalPresentation = resolveApprovalPresentation(validatedInput, action.approval);
				log.info("run: approval requested", actionMeta, { approvalPresentation });
				const approvalStartedAt = Date.now();
				const decision = await this.approvalRequester.request(
					{
						actionId,
						approvalPresentation,
						input: validatedInput,
						title: action.title,
						summary: action.summary,
						permission: action.permission,
					},
					context.signal,
				);
				const approvalDurationMs = Date.now() - approvalStartedAt;
				log.info("run: approval decided", actionMeta, {
					approved: decision.approved,
					inputChanged: decision.input !== undefined,
					durationMs: approvalDurationMs,
				});
				if (!decision.approved) {
					log.info("run: rejected", actionMeta, { durationMs: Date.now() - startedAt });
					return {
						status: "rejected",
						actionId,
						actionTitle: action.title,
						message: `The user rejected action "${action.title}" (${actionId}). The approval dialog was shown normally and the user deliberately clicked "Reject". Accept the user's decision, do not try the same action again, and ask the user what to do next.`,
					};
				}
				if (decision.input !== undefined) {
					validatedInput = action.validateInput(decision.input);
					log.info("run: approval input validated", actionMeta, summarizeActionInput(validatedInput));
					// 用户改写 input 后再次校验（如改成了另一个不存在的 id）。
					if (action.assertReady) {
						await action.assertReady(validatedInput, context);
						log.info("run: assertReady ok (post-approval)", actionMeta);
					}
				}
			} else if (requiresApproval) {
				log.info("run: approval bypassed (development)", actionMeta);
			}
			const result = await action.run(validatedInput, context);
			log.info("run: success", actionMeta, { approvalRequired, durationMs: Date.now() - startedAt });
			return result;
		} catch (error) {
			log.error("run: failed", failureMeta, {
				durationMs: Date.now() - startedAt,
				errorName: error instanceof Error ? error.name : "unknown",
				...(error instanceof ActionError ? { errorCode: error.code } : {}),
			});
			throw error;
		}
	}
}

function summarizeActionInput(input: JsonValue): Record<string, unknown> {
	if (Array.isArray(input)) return { inputType: "array", inputLength: input.length };
	if (input === null) return { inputType: "null" };
	if (typeof input !== "object") return { inputType: typeof input };
	return {
		inputType: "object",
		inputKeyCount: Object.keys(input).length,
	};
}
