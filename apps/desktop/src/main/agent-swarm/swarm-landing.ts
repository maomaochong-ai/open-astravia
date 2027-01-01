import { createHash } from "node:crypto";
import {
	mergeWorkingCopies,
	type SwarmConflictForModel,
	type SwarmLandingRecord,
	type SwarmSessionDocument,
	type SwarmWorker,
	swarmLandingRev,
	type TreeSnapshot,
} from "@astravia/agent-swarm";

export interface SwarmLandingDeps {
	snapshotTree(dir: string): Promise<TreeSnapshot>;
	applyTree(dir: string, snapshot: TreeSnapshot): Promise<void>;
}

export interface SwarmLandingOutcome {
	readonly status: "landed" | "conflicted" | "no-working-copy";
	readonly session: SwarmSessionDocument;
	readonly files: readonly string[];
	readonly conflicts: readonly SwarmConflictForModel[];
	readonly landing?: SwarmLandingRecord;
}

/**
 * 单只工蜂的落地协议：先同步、再合回。
 *
 * 1. 同步：把蜂后目录最新状态（基准快照 → 当前）合进工蜂副本，同时保留工蜂自己的改动。
 *    有冲突就停在同步这一步：冲突文件按蜂后版本留在副本里，返回 `conflicted`，不碰蜂后目录。
 * 2. 合回：以蜂后当前状态为 base，把同步后的副本三方合并回蜂后目录。
 * 3. 有实际改动时记一条可撤销的落地记录；无改动时同样推进基准快照并返回
 *    `landed`、`files: []`，但不产生记录。两种情况都把该工蜂的基准快照推进到
 *    合回结果，工蜂副本里的内容与合回结果一致，下一次同步从新基准开始。
 */
export async function landSwarmWorker(
	deps: SwarmLandingDeps,
	session: SwarmSessionDocument,
	workerId: string,
	options: {
		readonly landingId: string;
		readonly now: number;
		readonly verdict?: { readonly verified: boolean; readonly verdictOutdated: boolean };
	},
): Promise<SwarmLandingOutcome> {
	const worker = session.workers.find((candidate) => candidate.id === workerId);
	if (!worker) throw new Error(`Swarm worker not found: ${workerId}`);
	if (session.workspaceMode === "shared" || !worker.workingCopyPath) {
		return { status: "no-working-copy", session, files: [], conflicts: [] };
	}
	const copyDir = worker.workingCopyPath;
	const coordinatorNow = await deps.snapshotTree(session.cwd);
	const base = worker.baseSnapshot ?? coordinatorNow;
	const workerNow = await deps.snapshotTree(copyDir);

	const sync = mergeWorkingCopies(base, [
		{ workerId: "coordinator", snapshot: coordinatorNow },
		{ workerId: worker.id, snapshot: workerNow },
	]);
	if (sync.conflicts.length > 0) {
		const conflicts = sync.conflicts.map((conflict) => toConflictForModel(session, conflict));
		// 冲突文件先在副本里保留蜂后版本，其余文件正常同步，让工蜂能在副本里修完再重试。
		const syncedFiles: Record<string, string> = { ...sync.merged.files };
		for (const conflict of sync.conflicts) {
			const coordinatorText = coordinatorNow.files[conflict.path];
			if (coordinatorText !== undefined) syncedFiles[conflict.path] = coordinatorText;
		}
		await deps.applyTree(copyDir, { files: syncedFiles });
		return { status: "conflicted", session, files: conflicts.map((conflict) => conflict.path), conflicts };
	}
	await deps.applyTree(copyDir, sync.merged);

	const land = mergeWorkingCopies(coordinatorNow, [{ workerId: worker.id, snapshot: sync.merged }]);
	if (land.conflicts.length > 0) {
		const conflicts = land.conflicts.map((conflict) => toConflictForModel(session, conflict));
		return { status: "conflicted", session, files: conflicts.map((conflict) => conflict.path), conflicts };
	}
	await deps.applyTree(session.cwd, land.merged);

	const files = changedPaths(coordinatorNow, land.merged);
	const updatedWorkers = session.workers.map((candidate) =>
		candidate.id === worker.id
			? {
					...withoutBlocked(candidate),
					baseSnapshot: land.merged,
					unlandedFiles: 0,
					copyFingerprint: snapshotFingerprint(land.merged),
				}
			: candidate,
	);
	// 没有实际改动时只同步基准快照，不产生落地记录，也不返回 landingId。
	if (files.length === 0) {
		return {
			status: "landed",
			session: { ...session, workers: updatedWorkers, updatedAt: options.now },
			files,
			conflicts: [],
		};
	}
	const landing: SwarmLandingRecord = {
		id: options.landingId,
		rev: 1,
		workerId: worker.id,
		files,
		kind: "landed",
		status: "landed",
		undoSnapshot: coordinatorNow,
		...(options.verdict
			? { verified: options.verdict.verified, verdictOutdated: options.verdict.verdictOutdated }
			: {}),
		at: options.now,
	};
	const updated: SwarmSessionDocument = {
		...session,
		workers: updatedWorkers,
		landings: [...(session.landings ?? []), landing],
		updatedAt: options.now,
	};
	return { status: "landed", session: updated, files, conflicts: [], landing };
}

/** 撤销一次落地：把蜂后目录恢复到该次落地前的快照。 */
export async function undoSwarmLanding(
	deps: SwarmLandingDeps,
	session: SwarmSessionDocument,
	landingId: string,
	now: number,
): Promise<{ readonly session: SwarmSessionDocument; readonly landing: SwarmLandingRecord }> {
	const landings = session.landings ?? [];
	const landing = landings.find((candidate) => candidate.id === landingId);
	if (!landing) throw new Error(`Swarm landing not found: ${landingId}`);
	if (landing.status !== "landed") throw new Error(`Swarm landing is not active: ${landingId}`);
	if (!landing.undoSnapshot) throw new Error(`Swarm landing has no undo snapshot: ${landingId}`);
	if ((landing.kind ?? "landed") !== "landed") {
		throw new Error(`Swarm landing is not active: ${landingId}`);
	}
	const latestActive = [...landings]
		.reverse()
		.find((candidate) => (candidate.kind ?? "landed") === "landed" && candidate.status === "landed");
	if (latestActive?.id !== landingId) {
		throw new Error(`Only the most recent landing can be undone; undo later landings first: ${landingId}`);
	}
	// 落地之后蜂后目录又变过（手动编辑或后续动作）时拒绝整树回滚，避免覆盖后续改动。
	const worker = session.workers.find((candidate) => candidate.id === landing.workerId);
	if (worker?.baseSnapshot) {
		const current = await deps.snapshotTree(session.cwd);
		const changed = changedPaths(worker.baseSnapshot, current);
		if (changed.length > 0) {
			throw new Error(`Changed since the landing: ${changed.join(", ")}`);
		}
	}
	await deps.applyTree(session.cwd, landing.undoSnapshot);
	const undone: SwarmLandingRecord = { ...landing, status: "undone", rev: swarmLandingRev(landing) + 1 };
	return {
		session: {
			...session,
			workers: session.workers.map((candidate) =>
				candidate.id === landing.workerId
					? {
							...candidate,
							baseSnapshot: landing.undoSnapshot,
							unlandedFiles: landing.files.length,
							copyChangedAt: candidate.copyChangedAt ?? now,
						}
					: candidate,
			),
			landings: landings.map((candidate) => (candidate.id === landingId ? undone : candidate)),
			updatedAt: now,
		},
		landing: undone,
	};
}

/** 两棵快照树之间内容不同的路径，升序排列。 */
export function changedPaths(before: TreeSnapshot, after: TreeSnapshot): string[] {
	const paths = new Set([...Object.keys(before.files), ...Object.keys(after.files)]);
	return [...paths].filter((path) => before.files[path] !== after.files[path]).sort();
}

/** 树快照的稳定内容指纹，用于发现副本两次测量之间的变化。 */
export function snapshotFingerprint(snapshot: TreeSnapshot): string {
	const hash = createHash("sha256");
	for (const path of Object.keys(snapshot.files).sort()) {
		hash.update(path);
		hash.update("\0");
		hash.update(snapshot.files[path] ?? "");
		hash.update("\0");
	}
	return hash.digest("hex");
}

function withoutBlocked(worker: SwarmWorker): SwarmWorker {
	const { blockedReason: _blockedReason, blockedFiles: _blockedFiles, ...rest } = worker;
	return rest;
}

function toConflictForModel(
	session: SwarmSessionDocument,
	conflict: {
		readonly path: string;
		readonly kind: string;
		readonly contenders: readonly { readonly workerId: string; readonly content?: string }[];
	},
): SwarmConflictForModel {
	return {
		path: conflict.path,
		kind: conflict.kind,
		contenders: conflict.contenders.map((contender) => ({
			handle: contender.workerId === "coordinator" ? "coordinator" : handleOrId(session, contender.workerId),
			deleted: contender.content === undefined,
		})),
	};
}

function handleOrId(session: SwarmSessionDocument, workerId: string): string {
	return session.workers.find((worker) => worker.id === workerId)?.handle ?? workerId;
}
