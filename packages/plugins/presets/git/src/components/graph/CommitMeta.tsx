import type { PluginTranslate } from "@astravia-org/plugin-sdk";
import { useTranslation } from "@astravia-org/plugin-sdk";
import { Markdown } from "@astravia-org/theme-ui/plugin-ui";
import { Button } from "@astravia-org/ui";
import { splitCommitSubject } from "../../git/commitSubject";
import type { CommitNode } from "../../git/types";
import { CloseIcon } from "../icons";

/** `今天 14:10` for today, month and day otherwise, with the year once it is not this one. */
function commitTime(date: Date, locale: string, t: PluginTranslate): string {
	const now = new Date();
	const time = date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
	if (date.toDateString() === now.toDateString()) return t("time.today", { time });
	const sameYear = date.getFullYear() === now.getFullYear();
	return date.toLocaleString(locale, {
		...(sameYear ? {} : { year: "numeric" }),
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

/** The bar over a commit: which one it is, who made it and when. */
export function CommitBar({ node, onClose }: { node: CommitNode; onClose: () => void }): JSX.Element {
	const { t, locale } = useTranslation();
	const { prefix } = splitCommitSubject(node.subject);
	const date = node.timestamp ? new Date(node.timestamp * 1000) : null;
	return (
		<div className="flex h-9 shrink-0 items-center gap-3 pl-3 pr-1.5 text-[11.5px] text-muted-foreground">
			<Button
				type="button"
				variant="ghost"
				size="xs"
				onClick={() => void navigator.clipboard?.writeText(node.hash)}
				title={t("commit.copyHash")}
				className="git-mono -ml-1.5 px-1.5 text-[12px] font-medium text-foreground"
			>
				{node.hash.slice(0, 8)}
			</Button>
			{prefix && <span className="min-w-0 truncate">{prefix}</span>}
			<span className="ml-auto min-w-0 truncate" title={`${node.authorName} <${node.authorEmail}>`}>
				{node.authorName}
			</span>
			{date && (
				<span className="shrink-0" title={date.toLocaleString(locale)}>
					{commitTime(date, locale, t)}
				</span>
			)}
			<Button type="button" variant="ghost" size="icon-xs" onClick={onClose} title={t("commit.close")} aria-label={t("commit.close")}>
				<CloseIcon className="h-3.5 w-3.5" />
			</Button>
		</div>
	);
}

/** The commit message, scrolling along with the diffs below it. */
export function CommitMessage({ node }: { node: CommitNode }): JSX.Element {
	const body = node.body.trim();
	return (
		<div className="px-3 pb-3 pt-1">
			<h2 className="m-0 text-[15px] font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">
				{splitCommitSubject(node.subject).title}
			</h2>
			{body && <Markdown text={body} className="mt-2 max-w-[72ch] break-words text-[13px] text-muted-foreground" />}
		</div>
	);
}
