import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import {
	beeTextColor,
	PixelBee,
	SWARM_BUBBLE_MS,
	SWARM_COORDINATOR_COLOR,
	SwarmHiveView,
	type SwarmMemberId,
	SwarmTurnCardView,
	swarmWorkerColor,
} from "@astravia-org/theme-ui/swarm";
import { Button, cn } from "@astravia-org/ui";
import { Dialog } from "radix-ui";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	SWARM_GUIDE_COPIES,
	SWARM_GUIDE_EXAMPLES,
	SWARM_GUIDE_POST_COUNT,
	SWARM_GUIDE_STEPS,
	type SwarmGuideCopyWorker,
	type SwarmGuideExample,
	type SwarmGuideStep,
	swarmGuideModel,
} from "./swarm-guide-model";
import { useSwarmLabels } from "./swarm-labels";

/** 文档站「蜂巢协作」；站点按浏览器语言给中文或英文，地址不带语言前缀。 */
const SWARM_DOCS_URL = "https://docs.astravia.dev/product/swarm/";

/** 上一条气泡消失后再出下一条，读得完。 */
const POST_INTERVAL_MS = SWARM_BUBBLE_MS + 400;

/** 第一步：你说一句话，蜂后列出任务。卡片就是对话末尾的那张。 */
function TaskCardScene({ step, onOpen }: { step: "plan" | "report"; onOpen: () => void }): JSX.Element {
	const { t } = useTranslation("agent-swarm");
	const labels = useSwarmLabels();
	const model = useMemo(() => swarmGuideModel(t, step), [t, step]);
	return (
		<div className="flex h-full flex-col justify-center gap-5 p-5">
			<p className="max-w-[80%] self-end rounded-2xl bg-secondary px-3.5 py-2 text-[13px] text-foreground">
				{t(step === "plan" ? "guide.request" : "guide.followUp")}
			</p>
			<SwarmTurnCardView model={model} labels={labels} onOpen={onOpen} />
		</div>
	);
}

/** 第二步：真实的蜂巢图，留言一条条出现；点蜜蜂看它在做什么。 */
function HiveScene(): JSX.Element {
	const { t } = useTranslation("agent-swarm");
	const labels = useSwarmLabels();
	const [postCount, setPostCount] = useState(0);
	const [selectedId, setSelectedId] = useState<SwarmMemberId | null>(null);
	const model = useMemo(() => swarmGuideModel(t, "work", postCount), [t, postCount]);
	const selected = model.workers.find((worker) => worker.id === selectedId);
	useEffect(() => {
		if (postCount >= SWARM_GUIDE_POST_COUNT) return;
		const timer = window.setTimeout(() => setPostCount(postCount + 1), postCount === 0 ? 600 : POST_INTERVAL_MS);
		return () => window.clearTimeout(timer);
	}, [postCount]);
	return (
		<div className="relative flex h-full w-full flex-col">
			{selected ? (
				<p role="status" className="absolute top-4 left-5 z-10 text-[13px] text-foreground">
					<span className="mr-2 font-mono" style={{ color: beeTextColor(swarmWorkerColor(selected.dispatchIndex)) }}>
						@{selected.name}
					</span>
					{selected.title}
				</p>
			) : null}
			<SwarmHiveView
				model={model}
				labels={labels}
				selectedId={selectedId}
				onSelectMember={setSelectedId}
				onOpenMember={() => setSelectedId(null)}
			/>
		</div>
	);
}

function FileRow({ name, color }: { name: string; color: string }): JSX.Element {
	return (
		<li className="flex items-center gap-2 font-mono text-[12px] text-foreground">
			<span aria-hidden className="size-1.5 shrink-0" style={{ backgroundColor: color }} />
			<span className="truncate">{name}</span>
		</li>
	);
}

/** 第三步：亲手把工蜂副本里的改动合回项目，也能撤销。 */
function MergeScene(): JSX.Element {
	const { t } = useTranslation("agent-swarm");
	const [landed, setLanded] = useState<readonly SwarmGuideCopyWorker[]>([]);
	const toggle = (worker: SwarmGuideCopyWorker): void =>
		setLanded((current) =>
			current.includes(worker) ? current.filter((name) => name !== worker) : [...current, worker],
		);
	const landedCopies = SWARM_GUIDE_COPIES.filter((copy) => landed.includes(copy.worker));
	return (
		<div className="grid h-full grid-cols-2 items-stretch gap-4 p-5">
			<div className="flex flex-col gap-4">
				{SWARM_GUIDE_COPIES.map((copy) => {
					const color = swarmWorkerColor(copy.colorIndex);
					const done = landed.includes(copy.worker);
					return (
						<section key={copy.worker} className="flex flex-1 flex-col gap-3 rounded-xl bg-secondary/60 p-4">
							<h3 className="flex items-center gap-2 text-[12px] font-medium" style={{ color: beeTextColor(color) }}>
								<PixelBee kind="worker" color={color} size={26} />
								{t("guide.merge.copy", { worker: copy.worker })}
							</h3>
							<ul className={cn("flex flex-col gap-1.5 transition-opacity", done && "opacity-40")}>
								{copy.files.map((file) => (
									<FileRow key={file} name={file} color={color} />
								))}
							</ul>
							<Button
								size="sm"
								variant="outline"
								className="mt-auto self-start"
								aria-label={t(done ? "guide.merge.undoLabel" : "guide.merge.landLabel", { worker: copy.worker })}
								onClick={() => toggle(copy.worker)}
							>
								{t(done ? "landingLog.undo" : "guide.merge.land")}
							</Button>
						</section>
					);
				})}
			</div>
			<section aria-label={t("guide.merge.project")} className="flex flex-col gap-3 rounded-xl bg-secondary/60 p-4">
				<h3 className="flex h-[26px] items-center gap-2 text-[12px] font-medium text-foreground">
					<span aria-hidden className="icon-[solar--folder-linear] size-4" />
					{t("guide.merge.project")}
				</h3>
				<ul className="flex flex-col gap-1.5">
					<FileRow name="index.html" color="var(--muted-foreground)" />
					{landedCopies.flatMap((copy) =>
						copy.files.map((file) => <FileRow key={file} name={file} color={swarmWorkerColor(copy.colorIndex)} />),
					)}
				</ul>
				<p role="status" className="mt-auto text-[12px] leading-relaxed text-muted-foreground">
					{t(
						landed.length === 0
							? "guide.merge.untouched"
							: landed.length === SWARM_GUIDE_COPIES.length
								? "guide.merge.all"
								: "guide.merge.some",
					)}
				</p>
			</section>
		</div>
	);
}

/** 第五步：点一个例子，看该一个 Agent 做还是用蜂巢。 */
function FitScene(): JSX.Element {
	const { t } = useTranslation("agent-swarm");
	const [picked, setPicked] = useState<SwarmGuideExample | null>(null);
	const example = SWARM_GUIDE_EXAMPLES.find((item) => item.key === picked);
	return (
		<div className="flex h-full flex-col gap-4 p-5">
			<div className="grid grid-cols-2 gap-2.5">
				{SWARM_GUIDE_EXAMPLES.map((item) => (
					<button
						key={item.key}
						type="button"
						aria-pressed={item.key === picked}
						onClick={() => setPicked(item.key)}
						className={cn(
							"rounded-xl px-4 py-3.5 text-left text-[13px] leading-snug text-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
							item.key === picked ? "bg-accent" : "bg-secondary/60 hover:bg-secondary",
						)}
					>
						{t(`guide.fit.${item.key}.task`)}
					</button>
				))}
			</div>
			<div role="status" className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
				<div aria-hidden className="flex items-end gap-1.5">
					<PixelBee kind="queen" color={SWARM_COORDINATOR_COLOR} size={44} />
					{example?.swarm
						? [0, 1, 2].map((index) => (
								<PixelBee key={index} kind="worker" color={swarmWorkerColor(index)} state="working" size={34} />
							))
						: null}
				</div>
				{example ? (
					<>
						<p className="text-[15px] font-semibold text-foreground">
							{t(example.swarm ? "guide.fit.swarm" : "guide.fit.single")}
						</p>
						<p className="text-[12px] leading-relaxed text-muted-foreground">{t(`guide.fit.${example.key}.why`)}</p>
					</>
				) : (
					<p className="text-[13px] text-muted-foreground">{t("guide.fit.prompt")}</p>
				)}
			</div>
		</div>
	);
}

function Scene({ step, onShowHive }: { step: SwarmGuideStep; onShowHive: () => void }): JSX.Element {
	switch (step) {
		case "plan":
		case "report":
			return <TaskCardScene step={step} onOpen={onShowHive} />;
		case "work":
			return <HiveScene />;
		case "merge":
			return <MergeScene />;
		case "fit":
			return <FitScene />;
	}
}

/** 「了解蜂巢模式」舞台：左边是能动手的演示，右边是步骤与讲解，最后通向文档站。 */
export function SwarmGuideStage({ onClose }: { onClose: () => void }): JSX.Element {
	const { t } = useTranslation("agent-swarm");
	const [index, setIndex] = useState(0);
	const step = SWARM_GUIDE_STEPS[index];
	const last = index === SWARM_GUIDE_STEPS.length - 1;
	return (
		<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
			<StageDialogContent
				closeLabel={t("guide.close")}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<div className="h-[400px] w-[min(560px,calc(100vw-64px))] overflow-hidden rounded-2xl bg-card">
						<Scene key={step} step={step} onShowHive={() => setIndex(SWARM_GUIDE_STEPS.indexOf("work"))} />
					</div>
				}
			>
				<Dialog.Title className="text-[17px] font-semibold text-foreground">{t("guide.title")}</Dialog.Title>
				<Dialog.Description className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
					{t("guide.description")}
				</Dialog.Description>
				<ol className="mt-5 flex flex-col gap-1">
					{SWARM_GUIDE_STEPS.map((item, position) => {
						const current = position === index;
						return (
							<li key={item}>
								<button
									type="button"
									aria-current={current ? "step" : undefined}
									onClick={() => setIndex(position)}
									className={cn(
										"flex w-full items-baseline gap-2.5 rounded-md py-1 text-left text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
										current ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
									)}
								>
									<span className="w-3 shrink-0 tabular-nums">{position + 1}</span>
									{t(`guide.steps.${item}.title`)}
								</button>
								{current ? (
									<p className="pt-0.5 pb-2 pl-[22px] text-[12px] leading-relaxed text-muted-foreground">
										{t(`guide.steps.${item}.body`)}
									</p>
								) : null}
							</li>
						);
					})}
				</ol>
				<div className="mt-5 flex items-center gap-2">
					<Button size="sm" onClick={() => (last ? onClose() : setIndex(index + 1))}>
						{t(last ? "guide.done" : "guide.next")}
					</Button>
					<Button size="sm" variant="ghost" onClick={() => void window.astravia.shell.openExternal(SWARM_DOCS_URL)}>
						{t("guide.docs")}
						<span aria-hidden className="icon-[solar--arrow-right-up-linear] size-3.5" />
					</Button>
				</div>
			</StageDialogContent>
		</Dialog.Root>
	);
}
