import { bindCapability, type CapabilityRegistry } from "@astravia/capability-runtime";
import { type Disposable, DOMAIN_MEDIA_CAPABILITIES } from "@astravia-org/capability-sdk";
import { isCloudBuildEnabled } from "../../shared/feature-flags.js";
import type { ArtifactStore } from "../artifacts/artifact-store.js";
import { getCloudBridge } from "../cloud-bridge.js";
import type { JobManager } from "../jobs/job-manager.js";
import { getAppLogger } from "../logger.js";
import {
	ASTRAVIA_IMAGE_PROVIDER_ID,
	createAstraviaImageProvider,
} from "../media-generation/astravia-image-provider.js";
import { CustomImageProviderManager } from "../media-generation/custom-image-provider-manager.js";
import { CustomVideoProviderManager } from "../media-generation/custom-video-provider-manager.js";
import { MediaArtifactStore } from "../media-generation/media-artifact-store.js";
import { MediaProviderRegistry } from "../media-generation/media-provider-registry.js";

const DOMAIN_MEDIA_PROVIDER_OWNER = "astravia.domain.media";

export interface DesktopMediaRuntime {
	readonly providers: MediaProviderRegistry;
	readonly artifacts: MediaArtifactStore;
	/** 用户自配的 OpenAI 兼容图片服务；渲染层的「自定义图片服务」直接读写它。 */
	readonly customImageProviders: CustomImageProviderManager;
	/** 用户自配的视频服务；渲染层的「视频服务」直接读写它。 */
	readonly customVideoProviders: CustomVideoProviderManager;
}

let desktopMediaRuntime: DesktopMediaRuntime | undefined;

export function getDesktopMediaRuntime(): DesktopMediaRuntime {
	if (!desktopMediaRuntime) throw new Error("Desktop media runtime is not initialized");
	return desktopMediaRuntime;
}

export function registerDesktopMediaProviders(
	registry: CapabilityRegistry,
	artifactStore: ArtifactStore,
	jobs: JobManager,
): Disposable {
	const providers = new MediaProviderRegistry(jobs, getAppLogger("media-generation"), {
		// 登录态只决定平台内置服务是否可用；用户自配的图片/视频服务不依赖账号。
		isProviderAvailable: (descriptor) =>
			descriptor.id !== ASTRAVIA_IMAGE_PROVIDER_ID || (getCloudBridge()?.isSignedIn() ?? false),
	});
	const artifacts = new MediaArtifactStore(artifactStore);
	const customImageProviders = new CustomImageProviderManager(providers, artifacts, { fetch: globalThis.fetch });
	const customVideoProviders = new CustomVideoProviderManager(providers, artifacts, { fetch: globalThis.fetch });
	desktopMediaRuntime = { providers, artifacts, customImageProviders, customVideoProviders };
	// Astravia 图像生成走云端网关：lite 构建不注册，provider 列表中不出现。
	const astraviaRegistration = isCloudBuildEnabled()
		? providers.registerProvider(createAstraviaImageProvider(artifacts))
		: undefined;
	const capabilityRegistration = registry.registerOwner(DOMAIN_MEDIA_PROVIDER_OWNER, [
		bindCapability(DOMAIN_MEDIA_CAPABILITIES.LIST_PROVIDERS, {
			execute: async () => providers.listProviders(),
		}),
		bindCapability(DOMAIN_MEDIA_CAPABILITIES.SUBMIT, {
			execute: (input, context) => providers.submit(input, context.signal),
		}),
	]);
	return {
		dispose: () => {
			if (desktopMediaRuntime?.providers === providers) desktopMediaRuntime = undefined;
			customImageProviders.dispose();
			customVideoProviders.dispose();
			capabilityRegistration.dispose();
			astraviaRegistration?.dispose();
		},
	};
}
