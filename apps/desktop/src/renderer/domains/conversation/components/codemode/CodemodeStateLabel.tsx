import type { CodemodeRunState } from "@shared/conversation/codemode-runs";
import { useTranslation } from "react-i18next";

const STATE_COLOR: Record<CodemodeRunState, string> = {
	running: "text-amber-500/90",
	ok: "text-emerald-500/80",
	failed: "text-destructive/80",
	timeout: "text-amber-500/90",
	aborted: "text-muted-foreground/70",
};

/** Where a script ended up, in the colour of its outcome. */
export function CodemodeStateLabel({ state, className = "" }: { state: CodemodeRunState; className?: string }): JSX.Element {
	const { t } = useTranslation("chat");
	return <span className={`font-medium ${STATE_COLOR[state]} ${className}`}>{t(`codemodeTurn.state.${state}`)}</span>;
}
