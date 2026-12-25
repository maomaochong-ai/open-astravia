import { useTranslation } from "@astravia-org/plugin-sdk";
import { RiArrowLeftLine, RiArrowRightLine, RiCloseLine, RiFileCopyLine, RiFilmLine } from "../interactive/ig-icons";
import type { RemakeCharacter, RemakeScene, RemakeShot } from "./remake-plan";

export interface RemakeShotFilmstripProps {
	shots: readonly RemakeShot[];
	characters: readonly RemakeCharacter[];
	scenes: readonly RemakeScene[];
	selectedIndex: number;
	aspectRatio: string;
	onSelect: (index: number) => void;
	onMove: (index: number, delta: -1 | 1) => void;
	onDuplicate: (index: number) => void;
	onDelete: (index: number) => void;
	onAdd: () => void;
}

export function RemakeShotFilmstrip({
	shots,
	characters,
	scenes,
	selectedIndex,
	aspectRatio,
	onSelect,
	onMove,
	onDuplicate,
	onDelete,
	onAdd,
}: RemakeShotFilmstripProps) {
	const { t } = useTranslation();
	const characterName = (id: string) => characters.find((character) => character.id === id)?.name ?? "";
	const sceneName = (id: string) => scenes.find((scene) => scene.id === id)?.name ?? "";

	return (
		<div className="rmk-strip" data-ratio={aspectRatio} data-testid="remake-shot-strip">
			{shots.map((shot, index) => {
				const selected = index === selectedIndex;
				const title = shot.title.trim() || `${t("remake.defaultShotTitle")} ${index + 1}`;
				const chips = [
					...shot.characterIds.map(characterName).filter(Boolean),
					sceneName(shot.sceneId),
				].filter(Boolean);
				return (
					<div
						key={`${index}-${shot.title}`}
						className="rmk-shot"
						aria-current={selected ? "true" : undefined}
						data-testid={`remake-shot-${index}`}
					>
						<button type="button" className="rmk-shot-main" onClick={() => onSelect(index)}>
							<span className="rmk-pair" aria-hidden="true">
								<span className="rmk-thumb">
									<RiFilmLine size={16} />
								</span>
							</span>
							<span className="rmk-shot-meta">
								<span className="rmk-shot-no">#{index + 1}</span>
								<span className="rmk-shot-time">{shot.durationSec}s</span>
							</span>
							<strong className="rmk-shot-title">{title}</strong>
							{chips.length > 0 ? (
								<span className="rmk-shot-chips">
									{chips.map((chip, chipIndex) => (
										<span key={`${chip}-${chipIndex}`} className="rmk-shot-chip">
											{chip}
										</span>
									))}
								</span>
							) : null}
						</button>
						<div className="rmk-shot-actions">
							<button
								type="button"
								className="rmk-shot-action"
								aria-label={t("remake.shot.moveLeft")}
								title={t("remake.shot.moveLeft")}
								disabled={index === 0}
								onClick={(event) => {
									event.stopPropagation();
									onMove(index, -1);
								}}
							>
								<RiArrowLeftLine size={12} />
							</button>
							<button
								type="button"
								className="rmk-shot-action"
								aria-label={t("remake.shot.moveRight")}
								title={t("remake.shot.moveRight")}
								disabled={index === shots.length - 1}
								onClick={(event) => {
									event.stopPropagation();
									onMove(index, 1);
								}}
							>
								<RiArrowRightLine size={12} />
							</button>
							<button
								type="button"
								className="rmk-shot-action"
								aria-label={t("remake.shot.duplicate")}
								title={t("remake.shot.duplicate")}
								onClick={(event) => {
									event.stopPropagation();
									onDuplicate(index);
								}}
							>
								<RiFileCopyLine size={12} />
							</button>
							<button
								type="button"
								className="rmk-shot-action"
								aria-label={t("remake.shot.remove")}
								title={t("remake.shot.remove")}
								disabled={shots.length <= 1}
								onClick={(event) => {
									event.stopPropagation();
									onDelete(index);
								}}
							>
								<RiCloseLine size={12} />
							</button>
						</div>
					</div>
				);
			})}
			<button type="button" className="rmk-shot-add" onClick={onAdd}>
				+ {t("remake.shot.add")}
			</button>
		</div>
	);
}
