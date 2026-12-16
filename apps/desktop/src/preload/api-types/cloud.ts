export type CloudRequestMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** 渲染层经主进程访问 Astravia `/api/v1` 的请求；凭据只在主进程附带。 */
export interface CloudRequest {
	/** 相对 `/api/v1` 的路径，可带查询串。 */
	path: string;
	method?: CloudRequestMethod;
	body?: unknown;
	timeoutMs?: number;
}

export interface CloudResponse<T = unknown> {
	ok: boolean;
	status: number;
	code: number;
	message: string;
	data?: T;
}

export interface CloudBinaryRequest {
	path: string;
	timeoutMs?: number;
}

export interface CloudBinaryResponse {
	ok: boolean;
	status: number;
	contentType?: string;
	bytes?: Uint8Array;
	message?: string;
}

export interface CloudSseEvent {
	event: string;
	data: unknown;
}

export type CloudSseState = "disconnected" | "connecting" | "connected";

export interface DesktopCloudApi {
	request<T = unknown>(request: CloudRequest): Promise<CloudResponse<T>>;
	requestBinary(request: CloudBinaryRequest): Promise<CloudBinaryResponse>;
	startEvents(): Promise<void>;
	stopEvents(): Promise<void>;
	onEvent(handler: (event: CloudSseEvent) => void): () => void;
	onState(handler: (state: CloudSseState) => void): () => void;
}
