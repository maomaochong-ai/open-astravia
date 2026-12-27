import type { SwarmBoardPost, SwarmSessionDocument, SwarmWorker } from "@astravia/agent-swarm";

/** 用户直接告诉某只工蜂的话，以及它有回复后的回答。 */
export interface SwarmDirectExchange {
	/** React key：优先用结束这次往返的帖子 id / 序号。 */
	readonly key: string;
	/** 工蜂 handle。 */
	readonly worker: string;
	/** 用户指示的开头；多条指示合并为一段。 */
	readonly instruction: string;
	readonly reply: string | null;
}

function resolveWorker(session: SwarmSessionDocument, reference: string): SwarmWorker | undefined {
	const normalized = reference.trim().replace(/^@/, "").toLowerCase();
	return session.workers.find(
		(worker) =>
			worker.id === reference ||
			worker.handle.toLowerCase() === normalized ||
			worker.id.toLowerCase() === normalized,
	);
}

function directiveTargets(session: SwarmSessionDocument, post: SwarmBoardPost): readonly SwarmWorker[] {
	const targets: SwarmWorker[] = [];
	const push = (worker: SwarmWorker | undefined): void => {
		if (!worker || targets.some((candidate) => candidate.id === worker.id)) return;
		targets.push(worker);
	};
	for (const delivery of post.deliveries ?? []) {
		if (delivery.recipientId === session.coordinator.id) continue;
		push(session.workers.find((worker) => worker.id === delivery.recipientId));
	}
	if (targets.length === 0) {
		for (const name of post.to ?? []) {
			if (name === "coordinator" || name === "all") continue;
			push(resolveWorker(session, name));
		}
	}
	return targets;
}

function orderedPosts(session: SwarmSessionDocument): readonly SwarmBoardPost[] {
	return [...session.board].sort(
		(left, right) =>
			(left.seq ?? Number.MAX_SAFE_INTEGER) - (right.seq ?? Number.MAX_SAFE_INTEGER) ||
			left.timestamp - right.timestamp,
	);
}

/**
 * 用户直接发给工蜂的指示与它们的回答，按留言板顺序排列。一条回答会关闭该工蜂自上次回答以来
 * 的全部用户指示（多次指示可能被合并成一次工作）。
 */
export function swarmDirectExchanges(session: SwarmSessionDocument): SwarmDirectExchange[] {
	const exchanges: { readonly sort: number; readonly order: number; readonly exchange: SwarmDirectExchange }[] = [];
	const pending = new Map<
		string,
		{ readonly sort: number; readonly order: number; readonly key: string; readonly excerpts: string[] }
	>();
	let order = 0;
	for (const post of orderedPosts(session)) {
		if (post.source === "user-directive") {
			const text = post.text.trim();
			if (!text) continue;
			for (const worker of directiveTargets(session, post)) {
				const waiting = pending.get(worker.id);
				if (waiting) {
					waiting.excerpts.push(text);
					continue;
				}
				order += 1;
				pending.set(worker.id, {
					sort: post.seq ?? Number.MAX_SAFE_INTEGER,
					order,
					key: `directive:${post.id}:${worker.id}`,
					excerpts: [text],
				});
			}
			continue;
		}
		if (post.system?.kind === "directive") {
			const worker = resolveWorker(session, post.system.worker);
			if (!worker) continue;
			const waiting = pending.get(worker.id);
			if (waiting) {
				waiting.excerpts.push(post.system.excerpt);
				continue;
			}
			order += 1;
			pending.set(worker.id, {
				sort: post.seq ?? Number.MAX_SAFE_INTEGER,
				order,
				key: `directive:${post.id}:${worker.id}`,
				excerpts: [post.system.excerpt],
			});
			continue;
		}
		if (post.source !== "auto-return") continue;
		const waiting = pending.get(post.authorWorkerId);
		if (!waiting) continue;
		pending.delete(post.authorWorkerId);
		const worker = session.workers.find((candidate) => candidate.id === post.authorWorkerId);
		if (!worker) continue;
		order += 1;
		exchanges.push({
			sort: post.seq ?? Number.MAX_SAFE_INTEGER,
			order,
			exchange: {
				key: `reply:${post.id}`,
				worker: worker.handle,
				instruction: waiting.excerpts.join(" / "),
				reply: post.text,
			},
		});
	}
	for (const [workerId, waiting] of pending) {
		const worker = session.workers.find((candidate) => candidate.id === workerId);
		if (!worker) continue;
		exchanges.push({
			sort: waiting.sort,
			order: waiting.order,
			exchange: {
				key: waiting.key,
				worker: worker.handle,
				instruction: waiting.excerpts.join(" / "),
				reply: null,
			},
		});
	}
	return exchanges
		.sort((left, right) => left.sort - right.sort || left.order - right.order)
		.map(({ exchange }) => exchange);
}
