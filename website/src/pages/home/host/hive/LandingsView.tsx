import { useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import { useTr } from "../../../../app/i18n";
import { BeeAvatar } from "../BeeAvatar";
import { ownerColor } from "../TaskList";
import type { HostSession } from "../data";
import {
	HIVE_LANDINGS,
	hiveOwners,
	type HiveLandingRecord,
	type HiveLandingStatus,
	type HiveLandingVerdict,
} from "./hive-data";
import "./hive-board.css";

/** 每条落地记录默认展示的文件数，其余折叠。 */
const FILES_SHOWN = 2;

function speakerColor(owner: string): string {
	return `color-mix(in oklab, ${ownerColor(owner)} 72%, var(--host-fg))`;
}

function verdictOf(record: HiveLandingRecord): HiveLandingVerdict {
	return record.verified ? "verified" : record.verdictOutdated ? "outdated" : "none";
}

/**
 * 落地记录：每次落地的工蜂、时间、文件数、验证结论与撤销/恢复状态，按时间倒序。
 * 尚待处理的批次保留逐文件合并/丢弃的交互演示；只读或忙碌时给出对应禁用态。
 */
export function HiveLandingsView({
	session,
	busy = false,
	readOnly = false,
	bulkDecision = null,
}: {
	session: HostSession;
	busy?: boolean;
	readOnly?: boolean;
	/** 结束舞台选择「全部落地 / 全部丢弃」后，把仍待处理的记录批量落定。 */
	bulkDecision?: "landed" | "discarded" | null;
}) {
	const t = useTr();
	const [decided, setDecided] = useState<Record<string, HiveLandingStatus>>(() => {
		if (!bulkDecision) return {};
		const initial: Record<string, HiveLandingStatus> = {};
		for (const record of HIVE_LANDINGS) {
			if (record.initialStatus === "pending") initial[record.id] = bulkDecision;
		}
		return initial;
	});
	const [expandedFiles, setExpandedFiles] = useState<ReadonlySet<string>>(() => new Set());

	useEffect(() => {
		if (!bulkDecision) return;
		setDecided((prev) => {
			const next = { ...prev };
			for (const record of HIVE_LANDINGS) {
				if (record.initialStatus === "pending" && (next[record.id] ?? record.initialStatus) === "pending") {
					next[record.id] = bulkDecision;
				}
			}
			return next;
		});
	}, [bulkDecision]);

	const sessionOwners = new Set(hiveOwners(session));
	const scoped = HIVE_LANDINGS.filter((record) => sessionOwners.has(record.worker));
	const records = [...(scoped.length > 0 ? scoped : HIVE_LANDINGS)].sort((left, right) => right.at - left.at);

	const statusOf = (record: HiveLandingRecord): HiveLandingStatus => decided[record.id] ?? record.initialStatus;
	const setStatus = (id: string, next: HiveLandingStatus): void => {
		setDecided((prev) => ({ ...prev, [id]: next }));
	};
	const toggleFiles = (id: string): void => {
		setExpandedFiles((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const landedCount = records.filter((record) => statusOf(record) === "landed").length;
	const discardedCount = records.filter((record) => statusOf(record) === "discarded").length;
	const undoneCount = records.filter((record) => statusOf(record) === "undone").length;
	const doneCount = records.filter((record) => statusOf(record) !== "pending").length;
	const percent = records.length > 0 ? Math.round((doneCount / records.length) * 100) : 0;

	return (
		<section className="host-hive__view host-landings" aria-label={t("落地记录")} aria-busy={busy || undefined}>
			<header className="host-landings__head">
				<p className="host-landings__title">{t("落地记录")}</p>
				<span className="host-landings__count">{`${doneCount}/${records.length}`}</span>
			</header>
			<ul className="host-landings__list">
				{records.map((record) => {
					const status = statusOf(record);
					const kind = record.initialStatus === "discarded" ? "discarded" : "landed";
					const verdict = verdictOf(record);
					const expanded = expandedFiles.has(record.id);
					const shownFiles = expanded ? record.files : record.files.slice(0, FILES_SHOWN);
					const struck = status === "undone" && kind === "landed";
					return (
						<li
							className={
								status === "landed"
									? "host-landings__row is-landed"
									: status === "undone"
										? "host-landings__row is-undone"
										: status === "discarded"
											? "host-landings__row is-discarded"
											: status === "restored"
												? "host-landings__row is-restored"
												: "host-landings__row"
							}
							key={record.id}
							data-landing={record.id}
							data-landing-kind={kind}
							data-status={status}
						>
							<BeeAvatar
								color={ownerColor(record.worker)}
								size={32}
								state={status === "discarded" || status === "undone" ? "retired" : "idle"}
							/>
							<div className="host-landings__body">
								<div className="host-landings__top">
									<span
										className="host-landings__who"
										style={{ color: speakerColor(record.worker) }}
									>
										{`@${record.worker}`}
									</span>
									<time className="host-landings__time">{t(record.time)}</time>
									<span className="host-landings__actions">
										{status === "pending" ? (
											readOnly ? (
												<span className="host-landings__state is-readonly">
													{t("只读")}
												</span>
											) : (
												<>
													<button
														className="host-landings__action host-landings__action--land"
														type="button"
														disabled={busy}
														onClick={() => setStatus(record.id, "landed")}
													>
														{t("合并")}
													</button>
													<button
														className="host-landings__action host-landings__action--discard"
														type="button"
														disabled={busy}
														onClick={() => setStatus(record.id, "discarded")}
													>
														{t("丢弃")}
													</button>
												</>
											)
										) : null}
										{status === "landed" ? (
											<>
												<span
													className="host-landings__state is-landed"
													aria-live="polite"
												>
													<Check size={11} aria-hidden="true" />
													{t("已合并")}
												</span>
												{readOnly ? null : (
													<button
														className="host-landings__action"
														type="button"
														disabled={busy}
														onClick={() => setStatus(record.id, "undone")}
													>
														{t("撤销")}
													</button>
												)}
											</>
										) : null}
										{status === "undone" ? (
											<span className="host-landings__state is-undone" aria-live="polite">
												<X size={11} aria-hidden="true" />
												{t("已撤销")}
											</span>
										) : null}
										{status === "discarded" ? (
											<>
												<span
													className="host-landings__state is-discarded"
													aria-live="polite"
												>
													<X size={11} aria-hidden="true" />
													{t("已丢弃")}
												</span>
												{readOnly ? null : (
													<button
														className="host-landings__action"
														type="button"
														disabled={busy}
														onClick={() => setStatus(record.id, "restored")}
													>
														{t("恢复")}
													</button>
												)}
											</>
										) : null}
										{status === "restored" ? (
											<span
												className="host-landings__state is-restored"
												aria-live="polite"
											>
												<Check size={11} aria-hidden="true" />
												{t("已恢复")}
											</span>
										) : null}
									</span>
								</div>
								<div className="host-landings__line">
									<span className="host-landings__count">
										{t("{n} 个文件").replace("{n}", String(record.files.length))}
									</span>
									{kind === "landed" && verdict !== "none" ? (
										<span
											className={
												verdict === "verified"
													? "host-landings__verdict is-verified"
													: "host-landings__verdict is-outdated"
											}
											data-verdict={verdict}
										>
											{verdict === "verified" ? t("已核验") : t("已过期")}
										</span>
									) : null}
									{kind === "discarded" ? (
										<span className="host-landings__note">
											{status === "restored" ? t("已恢复") : t("改动已丢弃")}
										</span>
									) : null}
								</div>
								{kind === "landed" ? (
									<>
										<ul className="host-landings__files">
											{shownFiles.map((item) => (
												<li
													className={
														struck
															? "host-landings__file is-struck"
															: "host-landings__file"
													}
													key={item.file}
												>
													<span className="host-landings__path" title={item.file}>
														{item.file}
													</span>
													<span className="host-landings__stat">{item.stat}</span>
												</li>
											))}
										</ul>
										{record.files.length > FILES_SHOWN ? (
											<button
												className="host-landings__more"
												type="button"
												aria-expanded={expanded}
												onClick={() => toggleFiles(record.id)}
											>
												{expanded
													? t("收起文件")
													: t("展开其余 {n} 个文件").replace(
															"{n}",
															String(record.files.length - shownFiles.length),
														)}
											</button>
										) : null}
									</>
								) : null}
							</div>
						</li>
					);
				})}
			</ul>
			<footer className="host-landings__summary">
				<div className="host-landings__bar" aria-hidden="true">
					<span style={{ width: `${percent}%` }} />
				</div>
				<div className="host-landings__stats">
					<span className="host-landings__stat">
						{t("已合并")} {landedCount}
					</span>
					<span className="host-landings__stat">
						{t("已丢弃")} {discardedCount}
					</span>
					<span className="host-landings__stat">
						{t("已撤销")} {undoneCount}
					</span>
					<span className="host-landings__stat">{`${percent}%`}</span>
				</div>
			</footer>
		</section>
	);
}
