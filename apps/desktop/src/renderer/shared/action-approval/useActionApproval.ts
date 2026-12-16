import type { DesktopActionApprovalRequest, DesktopActionJsonValue } from "@preload/api.js";
import { useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import {
	actionApprovalStateAtom,
	beginActionApprovalResponseAtom,
	completeActionApprovalResponseAtom,
	failActionApprovalResponseAtom,
	GENERIC_ACTION_APPROVAL_PRESENTATION,
	registerActionApprovalPresenterAtom,
} from "../store/action-approval-atoms";
import { type ApprovalCountdownState, useApprovalCountdown } from "./useApprovalCountdown";

export interface ActiveActionApproval {
	request: DesktopActionApprovalRequest;
	responding: boolean;
	error: string | null;
	countdown: ApprovalCountdownState;
	approve: (input?: DesktopActionJsonValue) => void;
	reject: () => void;
}

const APPEARANCE_THEME_STAGE_PRESENTATION = "appearance.theme-change";

function isAppearanceThemeSetRequest(request: DesktopActionApprovalRequest): boolean {
	if (request.actionId !== "appearance.theme") return false;
	if (typeof request.input !== "object" || request.input === null || Array.isArray(request.input)) return false;
	return (request.input as Record<string, unknown>).type === "set";
}

export function resolveActionApprovalTargetPresentation(
	request: DesktopActionApprovalRequest | null,
	presenterCounts: Record<string, number>,
): string | null {
	if (!request) return null;
	const requestedPresentation = request.approvalPresentation || GENERIC_ACTION_APPROVAL_PRESENTATION;
	// appearance.theme (type=set) 无论调用方传 theme-change / picker / generic，统一由舞台接管。
	const normalizedPresentation =
		requestedPresentation === "appearance.picker" ||
		(requestedPresentation === GENERIC_ACTION_APPROVAL_PRESENTATION && isAppearanceThemeSetRequest(request))
			? APPEARANCE_THEME_STAGE_PRESENTATION
			: requestedPresentation;
	return normalizedPresentation !== GENERIC_ACTION_APPROVAL_PRESENTATION &&
		(presenterCounts[normalizedPresentation] ?? 0) > 0
		? normalizedPresentation
		: GENERIC_ACTION_APPROVAL_PRESENTATION;
}

export function useActionApproval(presentation: string): ActiveActionApproval | null {
	const { t } = useTranslation("common");
	const state = useAtomValue(actionApprovalStateAtom);
	const registerPresenter = useSetAtom(registerActionApprovalPresenterAtom);
	const beginResponse = useSetAtom(beginActionApprovalResponseAtom);
	const completeResponse = useSetAtom(completeActionApprovalResponseAtom);
	const failResponse = useSetAtom(failActionApprovalResponseAtom);

	useEffect(() => {
		registerPresenter({ presentation, mounted: true });
		return () => {
			registerPresenter({ presentation, mounted: false });
		};
	}, [presentation, registerPresenter]);

	const request = state.active;
	const targetPresentation = resolveActionApprovalTargetPresentation(request, state.presenterCounts);
	const visibleRequest = request && targetPresentation === presentation ? request : undefined;
	const countdown = useApprovalCountdown(visibleRequest?.expiresAt);

	const respond = useCallback(
		(approved: boolean, input?: DesktopActionJsonValue) => {
			if (!request || !beginResponse(request.approvalId)) return;
			void window.astravia.actionApproval
				.respond(request.approvalId, approved, input)
				.then((accepted) => {
					if (!accepted) {
						console.warn(`[action approval] Request is no longer pending: ${request.approvalId}`);
					}
					completeResponse(request.approvalId);
				})
				.catch((error: unknown) => {
					const message = error instanceof Error ? error.message : String(error);
					failResponse({
						approvalId: request.approvalId,
						error: t("actionApproval.respondFailed", { message }),
					});
				});
		},
		[beginResponse, completeResponse, failResponse, request, t],
	);

	if (!request || targetPresentation !== presentation) return null;

	return {
		request,
		responding: state.responding,
		error: state.error,
		countdown,
		approve: (input) => respond(true, input),
		reject: () => respond(false),
	};
}
