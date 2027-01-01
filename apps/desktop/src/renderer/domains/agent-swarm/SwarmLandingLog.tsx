import type { SwarmLandingRecord, SwarmWorker } from "@astravia/agent-swarm";
import { beeTextColor, memberDisplayName, SwarmBeeTile, swarmWorkerColor } from "@astravia-org/theme-ui/swarm";
import { cn } from "@shared/lib/utils";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { swarmLandingVerdict } from "./swarm-view-model-mapping";

/** 落地文件默认显示的数量，其余折叠。 */
const FILES_SHOWN = 4;

export interface SwarmLandingLogProps {
	readonly landings: readonly SwarmLandingRecord[];
	/** 蜂巢名册：按工蜂 id 找到它的 handle 与色板序号。 */
	readonly workers: readonly SwarmWorker[];
	/** 打开一次落地里的某个文件；其余文件可以从预览里切换。 */
	readonly onOpenFile: (files: readonly string[], index: number) => void;
	readonly busy: boolean;
	/** 已结束或回看更早的蜂巢只能查看，不能撤销或恢复。 */
	readonly readOnly: boolean;
	readonly onUndo: (landingId: string) => void;
	/** 把已丢弃快照恢复到工蜂副本。 */
	readonly onRestore: (landingId: string) => void;
}

/** 当前蜂巢的每次落地与撤销，新的在前；运行中可以撤销一次落地。 */
export function SwarmLandingLog({ landings, workers, ...row }: SwarmLandingLogProps): JSX.Element {
	const newestFirst = [...landings].sort((left, right) => right.at - left.at);
	const workersById = new Map(workers.map((worker, index) => [worker.id, { worker, index }]));
	return (
		<ul data-landing-log className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-[18px] pt-5 pb-6">
			{newestFirst.map((landing) => (
				<LandingRow key={landing.id} landing={landing} workersById={workersById} {...row} />
			))}
		</ul>
	);
}

function LandingRow({
	landing,
	workersById,
	onOpenFile,
	...action
}: {
	readonly landing: SwarmLandingRecord;
	readonly workersById: ReadonlyMap<string, { readonly worker: SwarmWorker; readonly index: number }>;
} & Omit<SwarmLandingLogProps, "landings" | "workers">): JSX.Element {
	const { t, i18n } = useTranslation("agent-swarm");
	const entry = workersById.get(landing.workerId);
	const byHandle = entry ? undefined : [...workersById.values()].find(({ worker }) => worker.handle === landing.workerId);
	const resolved = entry ?? byHandle;
	const color = swarmWorkerColor(resolved?.index ?? 0);
	const handle = resolved?.worker.handle ?? landing.workerId;
	const kind = landing.kind ?? "landed";
	const verdict = kind === "landed" ? swarmLandingVerdict(landing) : "none";
	return (
		<li data-landing={landing.id} data-landing-kind={kind} className="flex items-start gap-3">
			<SwarmBeeTile kind="worker" color={color} size={32} label={memberDisplayName(handle)} />
			<div className="min-w-0 flex-1">
				<div className="flex min-h-5 items-baseline gap-2">
					<span className="min-w-0 truncate text-[13px] font-semibold" style={{ color: beeTextColor(color) }}>
						{memberDisplayName(handle)}
					</span>
					<time className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
						{new Date(landing.at).toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit" })}
					</time>
					<span className="ml-auto shrink-0 text-[12px] text-muted-foreground">
						<LandingAction landing={landing} {...action} />
					</span>
				</div>
				<div className="text-[12px] leading-[18px] text-muted-foreground">
					{kind === "landed" ? (
						<>
							{t("landingLog.files", { count: landing.files.length })}
							{verdict === "none" ? null : (
								<span
									data-verdict={verdict}
									className={
										verdict === "verified"
											? "text-emerald-700 dark:text-emerald-400"
											: "text-amber-700 dark:text-amber-400"
									}
								>
									{" · "}
									{t(verdict === "verified" ? "landingLog.verified" : "landingLog.outdated")}
								</span>
							)}
						</>
					) : (
						t("landingLog.discarded")
					)}
				</div>
				{kind === "landed" ? (
					<LandingFiles files={landing.files} struck={landing.status === "undone"} onOpenFile={onOpenFile} />
				) : null}
			</div>
		</li>
	);
}

function LandingFiles({
	files,
	struck,
	onOpenFile,
}: {
	readonly files: readonly string[];
	readonly struck: boolean;
	readonly onOpenFile: SwarmLandingLogProps["onOpenFile"];
}): JSX.Element {
	const { t } = useTranslation("agent-swarm");
	const [expanded, setExpanded] = useState(false);
	const shown = expanded ? files : files.slice(0, FILES_SHOWN);
	return (
		<div className="mt-1.5 flex flex-col items-start font-mono text-[12px] leading-5">
			{shown.map((file, index) => (
				<button
					key={file}
					type="button"
					title={file}
					onClick={() => onOpenFile(files, index)}
					className={cn(
						"max-w-full truncate text-left text-foreground/80 underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:underline",
						struck && "line-through",
					)}
				>
					{file}
				</button>
			))}
			{shown.length < files.length ? (
				<button
					type="button"
					onClick={() => setExpanded(true)}
					className="font-sans text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
				>
					{t("landingLog.moreFiles", { count: files.length - shown.length })}
				</button>
			) : null}
		</div>
	);
}

function LandingAction({
	landing,
	busy,
	readOnly,
	onUndo,
	onRestore,
}: {
	readonly landing: SwarmLandingRecord;
	readonly busy: boolean;
	readonly readOnly: boolean;
	readonly onUndo: (landingId: string) => void;
	readonly onRestore: (landingId: string) => void;
}): JSX.Element | null {
	const { t } = useTranslation("agent-swarm");
	const kind = landing.kind ?? "landed";
	const done = kind === "landed" ? landing.status === "undone" : landing.status === "restored";
	if (done) return <span>{kind === "landed" ? t("landingLog.undone") : t("landingLog.restored")}</span>;
	if (readOnly) return null;
	return (
		<button
			type="button"
			disabled={busy}
			onClick={() => (kind === "landed" ? onUndo(landing.id) : onRestore(landing.id))}
			className="h-6 rounded-md bg-foreground/[0.06] px-2 text-foreground outline-none transition-colors hover:bg-foreground/[0.1] focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
		>
			{kind === "landed" ? t("landingLog.undo") : t("landingLog.restore")}
		</button>
	);
}
