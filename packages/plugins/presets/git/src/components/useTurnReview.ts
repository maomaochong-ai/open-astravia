import { useSyncExternalStore } from "react";
import type { ReviewTarget, TurnReview } from "../git/turnReview";
import { getTurnReview, subscribeTurnReviews } from "../git/turnReview";

/** The review of a conversation's last turn, re-rendering whenever it changes. */
export function useTurnReview(target: ReviewTarget): TurnReview | null {
	const { id, cwd, sessionPath } = target;
	const read = (): TurnReview | null => getTurnReview({ id, cwd, sessionPath });
	return useSyncExternalStore(subscribeTurnReviews, read, read);
}
