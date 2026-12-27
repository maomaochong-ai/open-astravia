package access

import (
	"context"
	"sync"
	"time"

	"astravia-im-gateway/internal/transport"
)

const (
	defaultAuditDedupWindow = 10 * time.Minute
	defaultAuditMaxEntries  = 1024
	defaultPairedConfirmMsg = "Account paired."
	defaultRateLimitMsg     = "You are sending messages too quickly. Please wait a moment."
)

type Auditor func(level string, msg string, fields map[string]any)

type Options struct {
	Audit          Auditor
	OnPaired       func(platform, userID string)
	OnPairingEnded func(reason PairingEndReason)
	Reply          func(ctx context.Context, chatID, text string) error
	Now            func() time.Time
	RateLimitReply string
}

// Gate wraps a transport.MessageHandler as the single access-control boundary
// for inbound IM messages, pairing claims, rate limiting, and audit logs.
type Gate struct {
	next transport.MessageHandler
	opts Options

	mu      sync.RWMutex
	policy  *compiledPolicy
	pairing Pairing

	limiter *rateLimiter

	auditMu   sync.Mutex
	auditSeen map[string]time.Time
}

var (
	_ transport.MessageHandler = (*Gate)(nil)
	_ transport.Admitter       = (*Gate)(nil)
)

func NewGate(next transport.MessageHandler, p Policy, opts Options) *Gate {
	if opts.Now == nil {
		opts.Now = time.Now
	}
	if opts.RateLimitReply == "" {
		opts.RateLimitReply = defaultRateLimitMsg
	}
	return &Gate{
		next:      next,
		opts:      opts,
		policy:    compilePolicy(p),
		limiter:   newRateLimiter(),
		auditSeen: make(map[string]time.Time),
	}
}

func (g *Gate) SetPolicy(p Policy) {
	g.mu.Lock()
	g.policy = compilePolicy(p)
	g.mu.Unlock()
}

func (g *Gate) StartPairing(code string, ttl time.Duration, confirmReply string) {
	g.mu.Lock()
	g.pairing.Start(code, ttl, confirmReply, g.opts.Now())
	g.mu.Unlock()
}

func (g *Gate) CancelPairing() {
	g.mu.Lock()
	cancelled := g.pairing.Cancel()
	g.mu.Unlock()
	if cancelled && g.opts.OnPairingEnded != nil {
		g.opts.OnPairingEnded(PairingEndCancelled)
	}
}

// Admit runs the pure policy check without consuming rate-limit tokens.
// During an active pairing window, private messages are admitted so the
// pairing claim can reach HandleInbound (transports should still avoid
// downloading media for unpaired strangers when not needed).
func (g *Gate) Admit(s transport.Sender) bool {
	g.mu.RLock()
	p := g.policy
	g.mu.RUnlock()
	return p.Decide(s) == ReasonAllowed
}

func (g *Gate) HandleInbound(ctx context.Context, msg transport.InboundMessage) error {
	now := g.opts.Now()

	// 1. Pairing window: only private text messages can claim.
	if msg.Private && msg.UserID != "" {
		g.mu.Lock()
		active := g.pairing.Active()
		confirmReply := g.pairing.ConfirmReply()
		var claimed bool
		var endReason PairingEndReason
		if active {
			claimed, endReason = g.pairing.TryClaim(msg.Text, now)
		}
		platform := g.policy.platform
		if platform == "" {
			platform = msg.Platform
		}
		g.mu.Unlock()

		if endReason != "" {
			g.audit("warn", "im access pairing ended", map[string]any{
				"platform": platform,
				"reason":   string(endReason),
			})
			if g.opts.OnPairingEnded != nil {
				g.opts.OnPairingEnded(endReason)
			}
		}
		if claimed {
			g.audit("info", "im access paired", map[string]any{
				"platform": platform,
				"userId":   msg.UserID,
				"chatId":   msg.ChatID,
				"private":  msg.Private,
				"reason":   string(ReasonPaired),
			})
			if g.opts.OnPaired != nil {
				g.opts.OnPaired(platform, msg.UserID)
			}
			if g.opts.Reply != nil {
				replyText := confirmReply
				if replyText == "" {
					replyText = defaultPairedConfirmMsg
				}
				_ = g.opts.Reply(ctx, msg.ChatID, replyText)
			}
			return nil
		}
	}

	// 2. Policy decision.
	g.mu.RLock()
	p := g.policy
	g.mu.RUnlock()

	sender := transport.Sender{
		UserID:    msg.UserID,
		Aliases:   msg.SenderAliases,
		Private:   msg.Private,
		Addressed: msg.Addressed,
	}
	reason := p.Decide(sender)
	if reason != ReasonAllowed {
		g.auditDenied(p.platform, msg, reason, now)
		return nil
	}

	// 3. Per-user rate limit for authorized senders.
	rateKey := NormalizeID(p.platform, msg.UserID)
	if rateKey == "" {
		rateKey = msg.UserID
	}
	ok, shouldReply := g.limiter.Allow(rateKey, now)
	if !ok {
		g.audit("warn", "im access rate limited", map[string]any{
			"platform": p.platform,
			"userId":   msg.UserID,
			"chatId":   msg.ChatID,
			"private":  msg.Private,
			"reason":   string(ReasonRateLimited),
		})
		if shouldReply && g.opts.Reply != nil {
			_ = g.opts.Reply(ctx, msg.ChatID, g.opts.RateLimitReply)
		}
		return nil
	}

	return g.next.HandleInbound(ctx, msg)
}

func (g *Gate) audit(level, msg string, fields map[string]any) {
	if g.opts.Audit != nil {
		g.opts.Audit(level, msg, fields)
	}
}

func (g *Gate) auditDenied(platform string, msg transport.InboundMessage, reason Reason, now time.Time) {
	if g.opts.Audit == nil {
		return
	}
	key := platform + "|" + msg.UserID + "|" + string(reason)
	g.auditMu.Lock()
	if prev, ok := g.auditSeen[key]; ok && now.Sub(prev) < defaultAuditDedupWindow {
		g.auditMu.Unlock()
		return
	}
	if len(g.auditSeen) >= defaultAuditMaxEntries {
		var oldestKey string
		var oldestTime time.Time
		first := true
		for k, ts := range g.auditSeen {
			if first || ts.Before(oldestTime) {
				oldestKey = k
				oldestTime = ts
				first = false
			}
		}
		if !first {
			delete(g.auditSeen, oldestKey)
		}
	}
	g.auditSeen[key] = now
	g.auditMu.Unlock()

	g.opts.Audit("warn", "im access denied", map[string]any{
		"platform": platform,
		"userId":   msg.UserID,
		"chatId":   msg.ChatID,
		"private":  msg.Private,
		"reason":   string(reason),
	})
}
