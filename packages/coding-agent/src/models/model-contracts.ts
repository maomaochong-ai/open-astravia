import type {
	Api,
	AssistantMessageEventStream,
	Context,
	Model,
	OAuthCredentials,
	OAuthProviderInterface,
	SimpleStreamOptions,
} from "@astravia/ai";

declare module "@astravia/ai" {
	// biome-ignore lint/correctness/noUnusedVariables: 模块增强的类型参数名必须与原声明一致
	interface Model<TApi extends Api> {
		modelId?: string;
	}
}

export type ModelCredential =
	| { readonly type: "api_key"; readonly key: string }
	| ({ readonly type: "oauth" } & OAuthCredentials);

export interface ModelCredentialStore {
	setFallbackResolver(resolver: (provider: string) => string | undefined): void;
	get(provider: string): ModelCredential | undefined;
	hasAuth(provider: string): boolean;
	getApiKey(provider: string): Promise<string | undefined>;
	/** 宿主在运行时注入的密钥（如桌面端从安全存储解出的）；models.json 里只留引用时靠它生成认证头。 */
	getRuntimeApiKey(provider: string): string | undefined;
	getOAuthProviders(): readonly OAuthProviderInterface[];
}

export interface CodingAgentProviderConfig {
	readonly baseUrl?: string;
	readonly apiKey?: string;
	readonly api?: Api;
	readonly streamSimple?: (
		model: Model<Api>,
		context: Context,
		options?: SimpleStreamOptions,
	) => AssistantMessageEventStream;
	readonly headers?: Readonly<Record<string, string>>;
	readonly authHeader?: boolean;
	readonly contextManagement?: "external";
	readonly compat?: Model<Api>["compat"];
	readonly oauth?: Omit<OAuthProviderInterface, "id">;
	readonly models?: readonly CodingAgentProviderModel[];
}

export interface CodingAgentProviderModel {
	readonly id: string;
	readonly name: string;
	readonly api?: Api;
	readonly baseUrl?: string;
	readonly reasoning: boolean;
	readonly reasoningLevels?: string[];
	readonly defaultReasoningLevel?: string;
	readonly input: readonly ("text" | "image")[];
	readonly cost: Model<Api>["cost"];
	readonly contextWindow: number;
	readonly maxTokens?: number;
	readonly headers?: Readonly<Record<string, string>>;
	readonly compat?: Model<Api>["compat"];
}

export type LocalModelConfigIssue =
	| {
			readonly scope: "file";
			readonly message: string;
			readonly filePath: string;
	  }
	| {
			readonly scope: "provider";
			readonly provider: string;
			readonly message: string;
			readonly filePath: string;
	  };

export interface CodingAgentModelCatalogView {
	refresh(): void;
	getError(): string | undefined;
	getLoadIssues(): readonly LocalModelConfigIssue[];
	getAll(): Model<Api>[];
	getAvailable(): Model<Api>[];
	find(provider: string, modelId: string): Model<Api> | undefined;
	isRemote(model: Model<Api>): boolean;
	getRemoteProviders(): Set<string>;
}

export interface CodingAgentModelRuntime extends CodingAgentModelCatalogView {
	getApiKey(model: Model<Api>): Promise<string | undefined>;
	getApiKeyForProvider(provider: string): Promise<string | undefined>;
	isUsingOAuth(model: Model<Api>): boolean;
	registerProvider(providerName: string, config: CodingAgentProviderConfig): void;
	setServerUrl(url: string | undefined): void;
	setServerToken(token: string | undefined): void;
	setServerTokenGetter(getter: () => string | undefined): void;
	loadRemoteModels(): Promise<"unauthorized" | undefined>;
}
