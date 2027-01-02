import { useEffect } from "react";
import { useTr } from "../../../../app/i18n";
import { ownerColor } from "../TaskList";
import { PixelBee } from "../swarm/PixelBee";
import "./swarm-chat.css";

/** 重启后还没有做完的工蜂。 */
export interface SwarmRestartWorker {
	readonly id: string;
	/** 工蜂 handle，可带或不带 @。 */
	readonly name: string;
	/** 派工顺序，决定蜜蜂颜色。 */
	readonly dispatchIndex: number;
	/** 被中断时正在做的任务（中文 key，展示时过 t）。 */
	readonly task?: string;
	/** 可选的自定义颜色；不传时按 owner 取色。 */
	readonly color?: string;
}

export interface SwarmRestartStageProps {
	/** 默认打开；传 false 时不渲染。 */
	readonly open?: boolean;
	readonly unfinished: readonly SwarmRestartWorker[];
	/** 动作执行中时禁用「继续」「结束」，关闭仍然可用。 */
	readonly busy?: boolean;
	readonly onContinue: () => void;
	readonly onEnd: () => void;
	/** 暂不处理：保持暂停，等用户下一次发消息再继续。 */
	readonly onClose: () => void;
	readonly className?: string;
}

function workerColor(worker: SwarmRestartWorker): string {
	return worker.color ?? ownerColor(worker.name);
}

/**
 * 应用重启中断蜂巢后的重启舞台：列出未完成工蜂，让用户选择继续、结束或暂不处理。
 * 与宿主 SwarmRestartStageView 语义一致，复用官网结束蜂巢舞台的样式。
 */
export function SwarmRestartStage({
	open = true,
	unfinished,
	busy = false,
	onContinue,
	onEnd,
	onClose,
	className,
}: SwarmRestartStageProps) {
	const t = useTr();

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [open, onClose]);

	if (!open) return null;

	return (
		<div
			className={
				className
					? `host-swarm-stage host-swarm-restart ${className}`
					: "host-swarm-stage host-swarm-restart"
			}
			role="dialog"
			aria-modal="true"
			aria-label={t("应用重启")}
		>
			<div className="host-swarm-stage__backdrop" aria-hidden="true" />
			<div className="host-swarm-stage__panel">
				<div className="host-swarm-stage__art">
					<div className="host-swarm-stage__bees" aria-hidden="true">
						<PixelBee kind="queen" color="#F5B82E" state="paused" size={38} />
						{unfinished.slice(0, 7).map((worker) => (
							<PixelBee
								key={worker.id}
								kind="worker"
								color={workerColor(worker)}
								state="paused"
								size={30}
							/>
						))}
					</div>
					<span className="host-swarm-stage__tag">{t("应用重启")}</span>
					<strong className="host-swarm-stage__title">
						{t("还有 {n} 个工蜂没做完").replace("{n}", String(unfinished.length))}
					</strong>
				</div>
				<dl className="host-swarm-stage__rows">
					{unfinished.map((worker) => {
						const handle = worker.name.startsWith("@") ? worker.name : `@${worker.name}`;
						return (
							<div key={worker.id}>
								<dt>
									<PixelBee kind="worker" color={workerColor(worker)} size={20} />
									<span>{handle}</span>
								</dt>
								<dd title={worker.task ? t(worker.task) : undefined}>
									{worker.task ? t(worker.task) : t("进行中")}
								</dd>
							</div>
						);
					})}
				</dl>
				<div className="host-swarm-stage__body">
					<span className="host-swarm-stage__eyebrow">{t("蜂巢被中断了")}</span>
					<h3>{t("蜂巢被中断了")}</h3>
					<p>
						{t("应用重启时蜂巢正在运行。继续会从停下的地方接着做，结束会走正常的收尾流程。")}
					</p>
				</div>
				<div className="host-swarm-stage__actions">
					<button
						className="host-swarm-stage__btn host-swarm-stage__btn--primary"
						type="button"
						disabled={busy}
						onClick={onContinue}
					>
						{t("继续")}
					</button>
					<button
						className="host-swarm-stage__btn host-swarm-stage__btn--ghost"
						type="button"
						disabled={busy}
						onClick={onEnd}
					>
						{t("结束蜂巢")}
					</button>
					<button
						className="host-swarm-stage__btn host-swarm-stage__btn--quiet"
						type="button"
						onClick={onClose}
					>
						{t("暂不处理")}
					</button>
					<button
						className="host-swarm-stage__close"
						type="button"
						aria-label={t("关闭")}
						onClick={onClose}
					>
						×
					</button>
				</div>
			</div>
		</div>
	);
}
