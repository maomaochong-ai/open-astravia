package hostproto

import (
	"encoding/json"
	"fmt"
	"time"
)

// Frame type discriminators. Strings are the wire format.
const (
	// Inbound (parent → child)
	TypeInit                = "init"
	TypeConfigUpdate        = "config_update"
	TypeShutdown            = "shutdown"
	TypeWechatBindStart     = "wechat_bind_start"
	TypeWechatLogout        = "wechat_logout"
	TypeWhatsappBindStart   = "whatsapp_bind_start"
	TypeWhatsappLogout      = "whatsapp_logout"
	TypeSignalBindStart     = "signal_bind_start"
	TypeSignalLogout        = "signal_logout"
	TypeFeishuBindStart     = "feishu_bind_start"
	TypeFeishuLogout        = "feishu_logout"
	TypeAccessPairingStart  = "access_pairing_start"
	TypeAccessPairingCancel = "access_pairing_cancel"

	// Outbound (child → parent)
	TypeReady              = "ready"
	TypeLog                = "log"
	TypeStatus             = "status"
	TypeStatePatch         = "state_patch"
	TypeMetric             = "metric"
	TypeWechatQR           = "wechat_qr"
	TypeWechatBindStatus   = "wechat_bind_status"
	TypeWechatBound        = "wechat_bound"
	TypeWechatUnbound      = "wechat_unbound"
	TypeWhatsappQR         = "whatsapp_qr"
	TypeWhatsappBindStatus = "whatsapp_bind_status"
	TypeWhatsappBound      = "whatsapp_bound"
	TypeWhatsappUnbound    = "whatsapp_unbound"
	TypeSignalQR           = "signal_qr"
	TypeSignalBindStatus   = "signal_bind_status"
	TypeSignalBound        = "signal_bound"
	TypeSignalUnbound      = "signal_unbound"
	TypeFeishuQR           = "feishu_qr"
	TypeFeishuBindStatus   = "feishu_bind_status"
	TypeFeishuBound        = "feishu_bound"
	TypeFeishuUnbound      = "feishu_unbound"
	TypeAccessPaired       = "access_paired"
	TypeAccessPairingEnded = "access_pairing_ended"
)

// Automation delivery frames. TypeAutomationDelivery (parent → child) is only
// sent to a sidecar whose ready event lists CapabilityAutomationDelivery;
// TypeAutomationDeliveryResult (child → parent) answers it. TypeDeliveryChat
// (child → parent) proposes the chat that should receive automation results.
const (
	TypeAutomationDelivery       = "automation_delivery"
	TypeAutomationDeliveryResult = "automation_delivery_result"
	TypeDeliveryChat             = "delivery_chat"
)

// Transport status values reported on TypeStatus events.
//
// TransportStatusAwaitingBind is wechat-specific: the sidecar is up and the
// wechat config slot is selected, but no credentials exist on disk yet so
// no transport is running. The parent should drive the bind flow via
// TypeWechatBindStart.
const (
	TransportStatusOffline      = "offline"
	TransportStatusConnecting   = "connecting"
	TransportStatusOnline       = "online"
	TransportStatusError        = "error"
	TransportStatusAwaitingBind = "awaiting_bind"
)

// FeishuConfig carries the credentials and options needed to spin up a
// feishu transport. Mirrors the configuration the parent persists in its
// own credential store.
type FeishuConfig struct {
	AppID             string `json:"appId"`
	AppSecret         string `json:"appSecret"`
	VerificationToken string `json:"verificationToken,omitempty"`
	EncryptKey        string `json:"encryptKey,omitempty"`
	BaseURL           string `json:"baseUrl,omitempty"`
	// AccountsDomain overrides the authorization host used by the
	// one-click registration flow (host only, e.g. accounts.feishu.cn).
	// Empty uses the mainland Feishu default; the flow switches to the
	// Lark host on its own when the scanning user belongs to a Lark
	// tenant.
	AccountsDomain string   `json:"accountsDomain,omitempty"`
	AllowedUserIDs []string `json:"allowedUserIds,omitempty"` // empty = deny everyone
	GroupPolicy    string   `json:"groupPolicy,omitempty"`
}

// WechatConfig is the (small) wechat slot in InitFrame. Unlike feishu,
// wechat has NO long-lived credentials in the protocol — the bot_token is
// obtained dynamically via the QR scan flow and persisted by the sidecar
// itself in StatePath. This struct only carries:
//
//   - the runtime flag (Enabled) so the host knows to select wechat as
//     the active transport;
//   - the absolute path to the persistent state file (so the parent can
//     keep that file alongside its other astravia data and override the
//     ~/.astravia/im-gateway/wechat.json default).
type WechatConfig struct {
	Enabled        bool     `json:"enabled"`
	StatePath      string   `json:"statePath,omitempty"`
	AllowedUserIDs []string `json:"allowedUserIds,omitempty"` // empty = deny everyone
	GroupPolicy    string   `json:"groupPolicy,omitempty"`
}

// TelegramConfig carries the credentials and options for the telegram
// transport (official Bot API, long polling — no public ingress needed).
type TelegramConfig struct {
	BotToken       string  `json:"botToken"`
	AllowedUserIDs []int64 `json:"allowedUserIds,omitempty"` // empty = deny everyone
	GroupPolicy    string  `json:"groupPolicy,omitempty"`
}

// SlackConfig carries the credentials for the slack transport (Socket Mode:
// bot token + app-level token, no public ingress needed).
type SlackConfig struct {
	BotToken          string   `json:"botToken"`                    // xoxb-…
	AppToken          string   `json:"appToken"`                    // xapp-…
	AllowedUserIDs    []string `json:"allowedUserIds,omitempty"`    // empty = deny everyone
	AllowedChannelIDs []string `json:"allowedChannelIds,omitempty"` // channel IDs, not names
	GroupPolicy       string   `json:"groupPolicy,omitempty"`
}

// DiscordConfig carries the credentials for the discord transport.
type DiscordConfig struct {
	BotToken        string   `json:"botToken"`
	AllowedUserIDs  []string `json:"allowedUserIds,omitempty"` // empty = deny everyone
	AllowedGuildIDs []string `json:"allowedGuildIds,omitempty"`
	GroupPolicy     string   `json:"groupPolicy,omitempty"`
}

// SignalConfig selects the signal transport. Two modes share this slot:
//
//   - managed (the default): Endpoint is empty and the sidecar locates the
//     user's signal-cli install, links the device via QR when needed, and
//     runs `signal-cli daemon --http` itself on a loopback port. CLIPath
//     and ConfigDir are optional overrides.
//   - user-managed (advanced): Endpoint points at a daemon the user runs
//     themselves, and Account names the number it serves. Nothing is
//     spawned.
//
// Either way the daemon — not this protocol — owns the Signal credentials.
type SignalConfig struct {
	Endpoint  string `json:"endpoint,omitempty"`  // set = user-managed daemon, e.g. http://127.0.0.1:8080
	Account   string `json:"account,omitempty"`   // E.164 number; discovered from signal-cli in managed mode
	CLIPath   string `json:"cliPath,omitempty"`   // explicit signal-cli executable; empty = discover
	ConfigDir string `json:"configDir,omitempty"` // signal-cli --config; empty = signal-cli default
	// OwnsConfigDir marks ConfigDir as created and owned by the parent app.
	// Only then may an unbind delete the local account data — a directory
	// the user manages themselves is never wiped.
	OwnsConfigDir  bool     `json:"ownsConfigDir,omitempty"`
	AllowedNumbers []string `json:"allowedNumbers,omitempty"` // empty = deny everyone
	GroupPolicy    string   `json:"groupPolicy,omitempty"`
	AttachmentsDir string   `json:"attachmentsDir,omitempty"` // signal-cli attachment cache; derived from ConfigDir when empty
}

// WhatsappConfig mirrors WechatConfig's shape: no long-lived credentials in
// the protocol — the session is established via the QR pairing flow
// (TypeWhatsappBindStart) and persisted by the sidecar in StatePath (a
// sqlite database owned by whatsmeow).
type WhatsappConfig struct {
	Enabled        bool     `json:"enabled"`
	StatePath      string   `json:"statePath,omitempty"`
	AllowedNumbers []string `json:"allowedNumbers,omitempty"` // empty = deny everyone
	GroupPolicy    string   `json:"groupPolicy,omitempty"`
}

// IMessageConfig configures the macOS-local imessage transport (chat.db
// polling + Messages.app automation). No credentials — access is granted
// via macOS permissions (Full Disk Access + Automation) on the host Mac.
type IMessageConfig struct {
	Enabled        bool     `json:"enabled"`
	DBPath         string   `json:"dbPath,omitempty"`         // default ~/Library/Messages/chat.db
	AllowedHandles []string `json:"allowedHandles,omitempty"` // empty = deny everyone
	GroupPolicy    string   `json:"groupPolicy,omitempty"`
}

// SessionStateEntry mirrors a single (im_user, chatID) routing entry.
type SessionStateEntry struct {
	UserID      string    `json:"userId"`
	ChatID      string    `json:"chatId"`
	SessionPath string    `json:"sessionPath,omitempty"`
	UpdatedAt   time.Time `json:"updatedAt,omitzero"`
}

// InitFrame is the first frame the parent must send after spawn. The sidecar
// blocks for up to 10s waiting for it; absence triggers a non-zero exit.
//
// ConversationCwd is the absolute cwd of desktop-app's virtual "对话" project
// (DEFAULT_CONVERSATION_CWD in fs.ts). All IM sessions live under this cwd;
// the gateway no longer carries a project list.
//
// The active transport is determined by which sub-config is non-nil:
//
//   - Feishu / Telegram / Slack / Discord / Signal non-nil → run that
//     transport with the carried credentials.
//   - Wechat / Whatsapp non-nil with Enabled=true → run that transport.
//     Credentials live in the sidecar-owned StatePath; if missing, the
//     sidecar enters awaiting_bind and waits for the matching bind-start
//     frame (TypeWechatBindStart / TypeWhatsappBindStart).
//   - IMessage non-nil with Enabled=true → run the imessage transport
//     (macOS-local, no credentials).
//
// Exactly one sub-config should be non-nil for a configured run; none
// yields the legacy "fall back to mock" behavior used in tests.
type InitFrame struct {
	Type            string              `json:"type"` // always TypeInit
	Feishu          *FeishuConfig       `json:"feishu,omitempty"`
	Wechat          *WechatConfig       `json:"wechat,omitempty"`
	Telegram        *TelegramConfig     `json:"telegram,omitempty"`
	Slack           *SlackConfig        `json:"slack,omitempty"`
	Discord         *DiscordConfig      `json:"discord,omitempty"`
	Signal          *SignalConfig       `json:"signal,omitempty"`
	Whatsapp        *WhatsappConfig     `json:"whatsapp,omitempty"`
	IMessage        *IMessageConfig     `json:"imessage,omitempty"`
	ConversationCwd string              `json:"conversationCwd"`
	State           []SessionStateEntry `json:"state"`
	LogLevel        string              `json:"logLevel,omitempty"` // debug|info|warn|error
	// CodingAgent overrides how the sidecar invokes the coding-agent
	// subprocess for IM sessions. When omitted, the sidecar falls back to
	// looking up `astravia` on PATH — fine for dev (where `bun link` puts it
	// there) but broken in production where the Astravia.app bundle does not
	// install a global CLI. Desktop-app's host runtime populates this with
	// the Astravia.app executable path + the `--agent-rpc` discriminator so
	// the spawned Electron process short-circuits into coding-agent's main.
	CodingAgent *CodingAgentSpec `json:"codingAgent,omitempty"`
}

// CodingAgentSpec describes the executable the sidecar should spawn for
// each IM-session coding-agent subprocess. The final argv is:
//
//	[Bin, PrefixArgs..., "--mode", "rpc", "--cwd", <cwd>, ...]
//
// PrefixArgs is where the parent stuffs e.g. `--agent-rpc` (to switch
// Astravia.app into CLI mode) or, in dev, the Electron main-entry path.
type CodingAgentSpec struct {
	Bin        string   `json:"bin"`
	PrefixArgs []string `json:"prefixArgs,omitempty"`
	// RunAsNode, when true, asks the sidecar to set ELECTRON_RUN_AS_NODE=1
	// before spawning Bin. Windows packaged desktop builds use this to run
	// the Electron executable as a Node runtime for coding-agent's CLI,
	// because the normal GUI mode closes stdio before RPC can handshake.
	RunAsNode bool `json:"runAsNode,omitempty"`
	// PackageDir, when non-empty, is forwarded to the spawned subprocess
	// as the `ASTRAVIA_PACKAGE_DIR` environment variable. The agent's
	// `getPackageDir()` defaults to walking up `__dirname` to find
	// `package.json` — which lands on the host bundle when coding-agent is
	// Vite-bundled into Electron's main process. Setting this explicitly
	// points at the staged assets dir so theme / template lookups
	// resolve correctly.
	PackageDir string `json:"packageDir,omitempty"`
	// ServerURL, when non-empty, is forwarded to the spawned subprocess as
	// the `ASTRAVIA_SERVER_URL` environment variable. coding-agent's main.ts
	// otherwise reads serverUrl from `~/.astravia/agent/settings.json`, which
	// may carry a stale LAN address (test env / fresh dev login residue)
	// that produces 401 on the prod gateway. With this env present the
	// agent ignores the settings residue and uses the host-injected URL.
	// Desktop-app populates it with its compile-time DEFAULT_SERVER_URL so
	// IM-session subprocesses talk to the same gateway the GUI does.
	ServerURL string `json:"serverUrl,omitempty"`
}

// ConfigUpdateFrame replaces the active credentials and/or switches the
// active transport. Triggers a reconnect because the underlying clients
// cannot swap creds in flight. Same nil-discriminator rule as InitFrame.
type ConfigUpdateFrame struct {
	Type     string          `json:"type"` // always TypeConfigUpdate
	Feishu   *FeishuConfig   `json:"feishu,omitempty"`
	Wechat   *WechatConfig   `json:"wechat,omitempty"`
	Telegram *TelegramConfig `json:"telegram,omitempty"`
	Slack    *SlackConfig    `json:"slack,omitempty"`
	Discord  *DiscordConfig  `json:"discord,omitempty"`
	Signal   *SignalConfig   `json:"signal,omitempty"`
	Whatsapp *WhatsappConfig `json:"whatsapp,omitempty"`
	IMessage *IMessageConfig `json:"imessage,omitempty"`
}

// ShutdownFrame requests graceful shutdown. Equivalent semantics to closing
// stdin.
type ShutdownFrame struct {
	Type string `json:"type"` // always TypeShutdown
}

// WechatBindStartFrame requests the sidecar begin (or restart) a wechat QR
// scan flow. Has no payload — the sidecar already knows the StatePath from
// the most recent InitFrame / ConfigUpdateFrame. Issuing this while a bind
// is in progress is a no-op (the existing flow continues).
type WechatBindStartFrame struct {
	Type string `json:"type"` // always TypeWechatBindStart
}

// WechatLogoutFrame requests the sidecar drop the persisted wechat
// credentials, stop any running wechat transport, and re-enter
// awaiting_bind state. The next TypeWechatBindStart frame can then start
// a fresh bind.
type WechatLogoutFrame struct {
	Type string `json:"type"` // always TypeWechatLogout
}

// ReadyEvent is the first frame the sidecar emits after init succeeds and
// the transport has been started. Indicates the parent may begin sending
// runtime updates.
type ReadyEvent struct {
	Type      string `json:"type"` // always TypeReady
	Version   string `json:"version"`
	Transport string `json:"transport"`
	// Capabilities lists optional inbound frames this sidecar accepts. An
	// older sidecar exits on unknown frames, so the parent must not send
	// them unless they are listed here.
	Capabilities []string `json:"capabilities,omitempty"`
}

// CapabilityAutomationDelivery marks support for TypeAutomationDelivery.
const CapabilityAutomationDelivery = "automation_delivery"

// CapabilityAccessPairing marks support for TypeAccessPairingStart / Cancel.
const CapabilityAccessPairing = "access_pairing"

// AccessPairingStartFrame opens a short-lived pairing window for the active
// channel. Any private message matching Code pairs its sender.
type AccessPairingStartFrame struct {
	Type         string `json:"type"` // always TypeAccessPairingStart
	Code         string `json:"code"`
	TTLSeconds   int    `json:"ttlSeconds"`
	ConfirmReply string `json:"confirmReply,omitempty"`
}

// AccessPairingCancelFrame closes any active pairing window.
type AccessPairingCancelFrame struct {
	Type string `json:"type"` // always TypeAccessPairingCancel
}

// AccessPairedEvent notifies the parent that a sender successfully claimed the
// active pairing code so the parent can persist UserID into the channel allowlist.
type AccessPairedEvent struct {
	Type     string `json:"type"` // always TypeAccessPaired
	Platform string `json:"platform"`
	UserID   string `json:"userId"`
}

// AccessPairingEndedEvent notifies the parent that the pairing window closed
// without a claim (expired, too_many_attempts, or cancelled).
type AccessPairingEndedEvent struct {
	Type   string `json:"type"` // always TypeAccessPairingEnded
	Reason string `json:"reason"`
}

// AutomationDeliveryFrame asks the sidecar to send a finished automation's
// result text to ChatID. The parent owns the choice of chat (it persists the
// target per channel from DeliveryChatEvent); the sidecar only sends.
type AutomationDeliveryFrame struct {
	Type      string `json:"type"` // always TypeAutomationDelivery
	RequestID string `json:"requestId"`
	ChatID    string `json:"chatId"`
	Text      string `json:"text"`
}

// DeliveryChatEvent proposes ChatID as the chat that receives automation
// results. Explicit is true when the user asked for it with /notify, and the
// parent always adopts it. Otherwise it comes from a private chat and the
// parent adopts it only while no target is set. Implicit proposals are sent
// for every private message so a cleared target can be filled again.
type DeliveryChatEvent struct {
	Type     string `json:"type"` // always TypeDeliveryChat
	ChatID   string `json:"chatId"`
	UserID   string `json:"userId"`
	Explicit bool   `json:"explicit"`
}

// AutomationDeliveryNoChat is the result code used when the frame carries no
// chat to send to.
const AutomationDeliveryNoChat = "no_chat"

// AutomationDeliveryResultEvent answers one AutomationDeliveryFrame with the
// same RequestID. Code is AutomationDeliveryNoChat or empty; Error carries
// the transport's failure message.
type AutomationDeliveryResultEvent struct {
	Type      string `json:"type"` // always TypeAutomationDeliveryResult
	RequestID string `json:"requestId"`
	OK        bool   `json:"ok"`
	Code      string `json:"code,omitempty"`
	Error     string `json:"error,omitempty"`
}

// LogEvent is a structured log line. Replaces file-based logging in host
// mode; the parent forwards these to its own log buffer / file sink.
type LogEvent struct {
	Type   string         `json:"type"` // always TypeLog
	Level  string         `json:"level"`
	Msg    string         `json:"msg"`
	Fields map[string]any `json:"fields,omitempty"`
	Time   time.Time      `json:"time"`
}

// StatusEvent reports transport connectivity. Sent on every state change.
type StatusEvent struct {
	Type      string    `json:"type"` // always TypeStatus
	Transport string    `json:"transport"`
	LastError string    `json:"lastError,omitempty"`
	Time      time.Time `json:"time"`
}

// StatePatchEvent reports a routing-table mutation. Parent persists the
// patch to its own state file.
type StatePatchEvent struct {
	Type   string `json:"type"` // always TypeStatePatch
	UserID string `json:"userId"`
	ChatID string `json:"chatId"`
	// SessionPath empty means "delete this entry". Non-empty means upsert.
	SessionPath string    `json:"sessionPath"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

// MetricEvent is a generic numeric metric (active session count, etc).
type MetricEvent struct {
	Type  string  `json:"type"` // always TypeMetric
	Name  string  `json:"name"`
	Value float64 `json:"value"`
}

// WechatQREvent carries one QR code for the parent to render. Url is the
// raw URL string the iLink server returned; the parent renders it as a
// scannable QR image (typically via the `qrcode` npm package). Attempt is
// 1-indexed and increments on each refresh after a previous expiration.
type WechatQREvent struct {
	Type    string `json:"type"` // always TypeWechatQR
	URL     string `json:"url"`
	Attempt int    `json:"attempt"`
}

// WechatBindStatusEvent reports a transition in the bind state machine.
// Status is one of WechatBindStatus*. Error is populated only when Status
// is WechatBindStatusFailed.
type WechatBindStatusEvent struct {
	Type   string `json:"type"` // always TypeWechatBindStatus
	Status string `json:"status"`
	Error  string `json:"error,omitempty"`
}

// WechatBoundEvent reports a successful bind. Emitted exactly once per
// bind, after WechatBindStatusEvent{confirmed} and after the credentials
// have been persisted to disk. The parent should treat receipt of this
// event as the cue to update its UI to "bound".
type WechatBoundEvent struct {
	Type        string `json:"type"` // always TypeWechatBound
	ILinkBotID  string `json:"ilink_bot_id"`
	ILinkUserID string `json:"ilink_user_id,omitempty"`
	BaseURL     string `json:"base_url,omitempty"`
}

// WechatUnboundEvent reports that credentials have been cleared (either by
// an explicit logout frame or by a server-side -14 expiry). After this
// event the sidecar is in awaiting_bind state.
type WechatUnboundEvent struct {
	Type   string `json:"type"` // always TypeWechatUnbound
	Reason string `json:"reason,omitempty"`
}

// Wechat bind status values reported on TypeWechatBindStatus events.
const (
	WechatBindStatusScanned    = "scanned"
	WechatBindStatusExpired    = "expired" // a refresh follows in WechatQREvent
	WechatBindStatusRedirected = "redirected"
	WechatBindStatusConfirmed  = "confirmed"
	WechatBindStatusFailed     = "failed"
	// 线上协议值，与 Desktop 的绑定状态机对齐，不随 misspell locale 改写。
	WechatBindStatusCancelled = "cancelled" //nolint:misspell // wire value
)

// WhatsappBindStartFrame requests the sidecar begin (or restart) a whatsapp
// QR pairing flow. Same semantics as WechatBindStartFrame: no payload, the
// sidecar knows StatePath from the latest init/config_update; a bind already
// in progress continues.
type WhatsappBindStartFrame struct {
	Type string `json:"type"` // always TypeWhatsappBindStart
}

// WhatsappLogoutFrame requests the sidecar drop the persisted whatsapp
// session, stop any running whatsapp transport, and re-enter awaiting_bind.
type WhatsappLogoutFrame struct {
	Type string `json:"type"` // always TypeWhatsappLogout
}

// WhatsappQREvent carries one QR pairing code. Code is the raw pairing
// string WhatsApp expects inside the QR image; the parent renders it.
// Attempt is 1-indexed and increments on each refresh after expiry.
type WhatsappQREvent struct {
	Type    string `json:"type"` // always TypeWhatsappQR
	Code    string `json:"code"`
	Attempt int    `json:"attempt"`
}

// WhatsappBindStatusEvent reports a transition in the whatsapp pairing state
// machine. Status reuses the WechatBindStatus* values (scanned / expired /
// confirmed / failed / canceled); Error is set only on failed.
type WhatsappBindStatusEvent struct {
	Type   string `json:"type"` // always TypeWhatsappBindStatus
	Status string `json:"status"`
	Error  string `json:"error,omitempty"`
}

// WhatsappBoundEvent reports a successful pairing, emitted after the session
// has been persisted to StatePath.
type WhatsappBoundEvent struct {
	Type string `json:"type"` // always TypeWhatsappBound
	// JID is the paired account's WhatsApp JID (user@s.whatsapp.net).
	JID string `json:"jid,omitempty"`
}

// WhatsappUnboundEvent reports that the whatsapp session has been cleared
// (explicit logout frame or server-side logout). Sidecar is awaiting_bind.
type WhatsappUnboundEvent struct {
	Type   string `json:"type"` // always TypeWhatsappUnbound
	Reason string `json:"reason,omitempty"`
}

// SignalBindStartFrame requests the sidecar begin (or restart) a signal-cli
// device-link flow. Same semantics as the wechat/whatsapp variants: no
// payload, an in-progress link keeps running.
type SignalBindStartFrame struct {
	Type string `json:"type"` // always TypeSignalBindStart
}

// SignalLogoutFrame requests the sidecar stop the signal transport and
// forget the linked account. signal-cli's own device registration is left
// on disk — unlinking a device is done from the phone — so this only drops
// Astravia's use of it and returns to awaiting_bind.
type SignalLogoutFrame struct {
	Type string `json:"type"` // always TypeSignalLogout
}

// SignalQREvent carries the `sgnl://linkdevice?...` URI signal-cli printed.
// The parent renders it as a QR code for Signal → Linked devices.
type SignalQREvent struct {
	Type    string `json:"type"` // always TypeSignalQR
	URI     string `json:"uri"`
	Attempt int    `json:"attempt"`
}

// SignalBindStatusEvent reports a transition in the link flow. Status reuses
// the WechatBindStatus* values (confirmed / failed / canceled); Error is
// set only on failed.
type SignalBindStatusEvent struct {
	Type   string `json:"type"` // always TypeSignalBindStatus
	Status string `json:"status"`
	Error  string `json:"error,omitempty"`
}

// SignalBoundEvent reports a completed link, carrying the account number
// signal-cli is now registered as so the parent can display it.
type SignalBoundEvent struct {
	Type    string `json:"type"` // always TypeSignalBound
	Account string `json:"account,omitempty"`
}

// SignalUnboundEvent reports that the signal link was dropped.
type SignalUnboundEvent struct {
	Type   string `json:"type"` // always TypeSignalUnbound
	Reason string `json:"reason,omitempty"`
}

// FeishuBindStartFrame requests the sidecar begin (or restart) the feishu
// one-click app registration flow (OAuth 2.0 Device Authorization Grant).
// No payload: the sidecar knows the domain from the latest init /
// config_update. An in-progress registration keeps running.
type FeishuBindStartFrame struct {
	Type string `json:"type"` // always TypeFeishuBindStart
}

// FeishuLogoutFrame requests the sidecar stop the feishu transport and
// forget the credentials it holds in memory, returning to awaiting_bind.
//
// The app itself keeps existing on the Feishu Open Platform — only its
// owner can delete it there — and the parent owns the persisted copy of
// the credentials, so this frame only drops the sidecar's use of them.
type FeishuLogoutFrame struct {
	Type string `json:"type"` // always TypeFeishuLogout
}

// FeishuQREvent carries the verification URL of a pending registration.
// The parent renders it as a QR code; scanning it in Feishu/Lark opens the
// page where the user creates (or picks) the app and confirms the scopes.
// ExpireIn is the URL's lifetime in seconds.
type FeishuQREvent struct {
	Type     string `json:"type"` // always TypeFeishuQR
	URL      string `json:"url"`
	ExpireIn int    `json:"expireIn,omitempty"`
	Attempt  int    `json:"attempt"`
}

// FeishuBindStatusEvent reports a transition in the registration flow.
// Status reuses the WechatBindStatus* values (scanned / confirmed / failed
// / canceled / expired); Error is set only on failed.
type FeishuBindStatusEvent struct {
	Type   string `json:"type"` // always TypeFeishuBindStatus
	Status string `json:"status"`
	Error  string `json:"error,omitempty"`
}

// FeishuBoundEvent reports a completed registration.
//
// It is the only frame that travels child → parent carrying secrets: the
// app credentials the user just minted belong to the parent's credential
// store, and the sidecar deliberately keeps no copy on disk. The pipe is
// the private stdio channel between the two processes; AppSecret must
// never be logged.
type FeishuBoundEvent struct {
	Type      string `json:"type"` // always TypeFeishuBound
	AppID     string `json:"appId"`
	AppSecret string `json:"appSecret"`
	// Tenant brand reported by the platform: "feishu" or "lark". The
	// parent uses it to pin the API base URL for the created app.
	TenantBrand string `json:"tenantBrand,omitempty"`
	// open_id of the user who scanned, when the platform returned it.
	OpenID string `json:"openId,omitempty"`
}

// FeishuUnboundEvent reports that the sidecar dropped its feishu
// credentials and is back in awaiting_bind.
type FeishuUnboundEvent struct {
	Type   string `json:"type"` // always TypeFeishuUnbound
	Reason string `json:"reason,omitempty"`
}

// envelope is a minimal probe used to discriminate inbound frames before
// dispatching to the typed decoder.
type envelope struct {
	Type string `json:"type"`
}

// DecodeInbound parses one line of NDJSON into the appropriate inbound
// frame variant. Returns a typed pointer (*InitFrame, *ConfigUpdateFrame,
// *ShutdownFrame) or an error.
func DecodeInbound(line []byte) (any, error) {
	var env envelope
	if err := json.Unmarshal(line, &env); err != nil {
		return nil, fmt.Errorf("hostproto: parse envelope: %w", err)
	}
	switch env.Type {
	case TypeInit:
		var f InitFrame
		if err := json.Unmarshal(line, &f); err != nil {
			return nil, fmt.Errorf("hostproto: parse init: %w", err)
		}
		return &f, nil
	case TypeConfigUpdate:
		var f ConfigUpdateFrame
		if err := json.Unmarshal(line, &f); err != nil {
			return nil, fmt.Errorf("hostproto: parse config_update: %w", err)
		}
		return &f, nil
	case TypeShutdown:
		var f ShutdownFrame
		if err := json.Unmarshal(line, &f); err != nil {
			return nil, fmt.Errorf("hostproto: parse shutdown: %w", err)
		}
		return &f, nil
	case TypeWechatBindStart:
		var f WechatBindStartFrame
		if err := json.Unmarshal(line, &f); err != nil {
			return nil, fmt.Errorf("hostproto: parse wechat_bind_start: %w", err)
		}
		return &f, nil
	case TypeWechatLogout:
		var f WechatLogoutFrame
		if err := json.Unmarshal(line, &f); err != nil {
			return nil, fmt.Errorf("hostproto: parse wechat_logout: %w", err)
		}
		return &f, nil
	case TypeWhatsappBindStart:
		var f WhatsappBindStartFrame
		if err := json.Unmarshal(line, &f); err != nil {
			return nil, fmt.Errorf("hostproto: parse whatsapp_bind_start: %w", err)
		}
		return &f, nil
	case TypeWhatsappLogout:
		var f WhatsappLogoutFrame
		if err := json.Unmarshal(line, &f); err != nil {
			return nil, fmt.Errorf("hostproto: parse whatsapp_logout: %w", err)
		}
		return &f, nil
	case TypeSignalBindStart:
		var f SignalBindStartFrame
		if err := json.Unmarshal(line, &f); err != nil {
			return nil, fmt.Errorf("hostproto: parse signal_bind_start: %w", err)
		}
		return &f, nil
	case TypeSignalLogout:
		var f SignalLogoutFrame
		if err := json.Unmarshal(line, &f); err != nil {
			return nil, fmt.Errorf("hostproto: parse signal_logout: %w", err)
		}
		return &f, nil
	case TypeFeishuBindStart:
		var f FeishuBindStartFrame
		if err := json.Unmarshal(line, &f); err != nil {
			return nil, fmt.Errorf("hostproto: parse feishu_bind_start: %w", err)
		}
		return &f, nil
	case TypeFeishuLogout:
		var f FeishuLogoutFrame
		if err := json.Unmarshal(line, &f); err != nil {
			return nil, fmt.Errorf("hostproto: parse feishu_logout: %w", err)
		}
		return &f, nil
	case TypeAutomationDelivery:
		var f AutomationDeliveryFrame
		if err := json.Unmarshal(line, &f); err != nil {
			return nil, fmt.Errorf("hostproto: parse automation_delivery: %w", err)
		}
		return &f, nil
	case TypeAccessPairingStart:
		var f AccessPairingStartFrame
		if err := json.Unmarshal(line, &f); err != nil {
			return nil, fmt.Errorf("hostproto: parse access_pairing_start: %w", err)
		}
		return &f, nil
	case TypeAccessPairingCancel:
		var f AccessPairingCancelFrame
		if err := json.Unmarshal(line, &f); err != nil {
			return nil, fmt.Errorf("hostproto: parse access_pairing_cancel: %w", err)
		}
		return &f, nil
	case "":
		return nil, fmt.Errorf("hostproto: missing type field")
	default:
		return nil, fmt.Errorf("hostproto: unknown inbound type %q", env.Type)
	}
}

// EncodeFrame marshals an outbound event into a single-line JSON byte slice
// terminated by '\n'. The "type" tag must already be set on the value.
func EncodeFrame(v any) ([]byte, error) {
	data, err := json.Marshal(v)
	if err != nil {
		return nil, fmt.Errorf("hostproto: marshal: %w", err)
	}
	return append(data, '\n'), nil
}
