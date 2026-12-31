本 Kotlin Multiplatform Android 客户端支持远程协议 v2：可以扫描 Desktop 的配对二维码，或手动输入电脑的局域网地址并核对 6 位验证码完成配对。连接先用局域网或 Cloudflare 中继完成发现、鉴权和 WebRTC 信令，随后把对话、状态、诊断、画面和输入全部切到 P2P；P2P 不可达或断开时自动退回局域网或中继并继续重试。

桌面侧的状态由 `domain/work/DesktopMirror`（对应 iPhone 端 `AstraviaKit` 的 `AppModel`）统一持有：配对记录（`domain/remote/pairing`）、唯一的桌面连接与断线重连（`domain/remote/link/DesktopLink`，对应 `ChannelManager`）、会话列表与聊天记录的离线缓存（`data/remote/SessionCache`，SQLite 存 JSON）。协议载荷解析、会话记录归并、按轮合并、筛选排序等纯逻辑按 `AstraviaKit` 逐文件移植，单元测试在 `commonTest` 中对应 iPhone 端用例；主机测试用 `commonTest` 里的 `FakeDesktop` 走真实的 v2 握手与加密。

This is a Kotlin Multiplatform project targeting Android.

* [/shared](./shared/src) is for code that will be shared across your Compose Multiplatform applications.
  It contains several subfolders:
  - [commonMain](./shared/src/commonMain/kotlin) is for code that’s common for all targets.
  - Other folders are for Kotlin code that will be compiled for only the platform indicated in the folder name.
    For example, [androidMain](./shared/src/androidMain/kotlin) holds the Android-specific `actual`
    implementations of the `expect` declarations in `commonMain`.

* [/androidApp](./androidApp/src) is the Android application entry point.

### Running the app

Use the run configurations provided by the run widget in your IDE's toolbar. You can also use this command:

- Android app: `./gradlew :androidApp:assembleDebug`

### Release APK

正式桌面发版时，GitHub CI 从同一提交自动构建固定密钥签名的 Android APK，
只提供 arm64-v8a 架构，并上传到对应 GitHub Release 的 `Astravia-arm64-v8a.apk`；
文件名不附桌面版本或 `android`。应用自己的版本独立维护在 `gradle.properties` 的
`astraviaAndroidVersionName` 与 `astraviaAndroidVersionCode` 中，不跟随桌面版本。签名配置与失败重跑见
[桌面发版说明](../../../docs/desktop/release-ci.md#同期-android-apk)。

本地 Release 构建需设置 `ASTRAVIA_ANDROID_KEYSTORE_PATH`、`ASTRAVIA_ANDROID_KEYSTORE_PASSWORD`、`ASTRAVIA_ANDROID_KEY_ALIAS`、
`ASTRAVIA_ANDROID_KEY_PASSWORD`，再运行 `./gradlew -PastraviaSplitApks=true :androidApp:assembleRelease`；缺少配置会明确失败。
Debug 构建与测试不需要这些凭据。

### Running tests

Use the run button in your IDE's editor gutter, or run tests using Gradle tasks:

- Android tests: `./gradlew :shared:testAndroidHostTest`
- Android emulator/device tests: `./gradlew :shared:connectedAndroidDeviceTest`

### Remote Desktop developer preview

The entries to this page are hidden until it is mature: set `REMOTE_CONTROL_OFFERED` in `RootApp.kt` to `true` (and enable `remote_control` in `shortcuts.xml`) to show them.

Run the Cloudflare relay and Desktop locally, then scan the v2 pairing QR code shown in Desktop settings. The Remote Control page (from Home or Settings) renders the peer-to-peer desktop stream full screen; pointer, wheel, hardware keyboard, chat, status, and diagnostics use WebRTC DataChannels after bootstrap.

The network label follows the video transport's selected ICE pair. Native WebRTC interface/VPN metadata and the selected interface's real IP prefix distinguish LAN, internet, VPN, and TURN-relayed connections. Hidden addresses, missing interface evidence, and ambiguous routed private networks are explicitly shown as undetermined P2P connections. Interface addresses are used in memory only, never logged or persisted.

---

Learn more about [Kotlin Multiplatform](https://www.jetbrains.com/help/kotlin-multiplatform-dev/get-started.html)…
