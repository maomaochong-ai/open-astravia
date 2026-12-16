import { randomUUID } from "node:crypto";
import type { LangfuseSpanProcessorParams } from "@langfuse/otel";
import type {
	RuntimeObservation,
	RuntimeObservationStartOptions,
	RuntimeObservationType,
	RuntimeObservationUpdate,
	RuntimeTracer,
} from "./index.js";

export interface LangfuseRuntimeTracerOptions extends LangfuseSpanProcessorParams {
	serviceName?: string;
}

/**
 * Lazily loads `@langfuse/*` and `@opentelemetry/sdk-node` only when Langfuse tracing is actually enabled.
 * Keeps the synchronous `RuntimeTracer` return contract while allowing bundlers to code-split the SDK out
 * of cold-start main bundles.
 */
export function createLangfuseRuntimeTracer(options: LangfuseRuntimeTracerOptions = {}): RuntimeTracer {
	return new LazyLangfuseRuntimeTracer(options);
}

export function createLangfuseRuntimeTracerFromEnv(env: NodeJS.ProcessEnv = process.env): RuntimeTracer | undefined {
	if (env.ASTRAVIA_TRACING !== "langfuse") {
		return undefined;
	}

	return createLangfuseRuntimeTracer({
		baseUrl: env.LANGFUSE_BASE_URL,
		publicKey: env.LANGFUSE_PUBLIC_KEY,
		secretKey: env.LANGFUSE_SECRET_KEY,
		environment: env.LANGFUSE_TRACING_ENVIRONMENT,
		release: env.LANGFUSE_RELEASE,
		serviceName: env.OTEL_SERVICE_NAME ?? "astravia-agent",
	});
}

class LazyLangfuseRuntimeTracer implements RuntimeTracer {
	private delegate: RuntimeTracer | undefined;
	private delegatePromise: Promise<RuntimeTracer> | undefined;

	constructor(private readonly options: LangfuseRuntimeTracerOptions) {
		void this.ensureDelegate().catch(() => undefined);
	}

	private ensureDelegate(): Promise<RuntimeTracer> {
		if (this.delegate) return Promise.resolve(this.delegate);
		this.delegatePromise ??= import("./langfuse-runtime.js").then(({ createImmediateLangfuseRuntimeTracer }) => {
			this.delegate = createImmediateLangfuseRuntimeTracer(this.options);
			return this.delegate;
		});
		return this.delegatePromise;
	}

	startObservation(
		name: string,
		update?: RuntimeObservationUpdate,
		options?: RuntimeObservationStartOptions,
	): RuntimeObservation {
		if (this.delegate) {
			return this.delegate.startObservation(name, update, options);
		}
		return new DeferredRuntimeObservation(
			this.ensureDelegate().then((tracer) => tracer.startObservation(name, update, options)),
			options?.type ?? "span",
		);
	}

	async flush(): Promise<void> {
		const tracer = await this.ensureDelegate();
		await tracer.flush?.();
	}

	async shutdown(): Promise<void> {
		const tracer = await this.ensureDelegate();
		await tracer.shutdown?.();
	}
}

class DeferredRuntimeObservation implements RuntimeObservation {
	readonly id: string;
	readonly traceId: string;
	readonly type: RuntimeObservationType;
	private resolved: RuntimeObservation | undefined;
	private readonly pendingActions: Array<(observation: RuntimeObservation) => void> = [];

	constructor(
		private readonly targetPromise: Promise<RuntimeObservation>,
		type: RuntimeObservationType,
		traceId?: string,
	) {
		this.id = randomUUID();
		this.traceId = traceId ?? randomUUID();
		this.type = type;
		void this.targetPromise
			.then((observation) => {
				this.resolved = observation;
				for (const action of this.pendingActions.splice(0)) {
					action(observation);
				}
			})
			.catch(() => {
				this.pendingActions.length = 0;
			});
	}

	startObservation(
		name: string,
		update?: RuntimeObservationUpdate,
		options?: RuntimeObservationStartOptions,
	): RuntimeObservation {
		if (this.resolved) {
			return this.resolved.startObservation(name, update, options);
		}
		return new DeferredRuntimeObservation(
			this.targetPromise.then((observation) => observation.startObservation(name, update, options)),
			options?.type ?? "span",
			this.traceId,
		);
	}

	update(update: RuntimeObservationUpdate): void {
		if (this.resolved) {
			this.resolved.update(update);
			return;
		}
		this.pendingActions.push((observation) => observation.update(update));
	}

	end(update?: RuntimeObservationUpdate): void {
		if (this.resolved) {
			this.resolved.end(update);
			return;
		}
		this.pendingActions.push((observation) => observation.end(update));
	}
}
