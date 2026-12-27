package access

import (
	"context"
	"testing"
	"time"

	"astravia-im-gateway/internal/transport"
)

type recordingHandler struct {
	msgs []transport.InboundMessage
}

func (h *recordingHandler) HandleInbound(_ context.Context, msg transport.InboundMessage) error {
	h.msgs = append(h.msgs, msg)
	return nil
}

func TestGate_DeniedMessageNeverReachesNextAndDedupsAudit(t *testing.T) {
	now := time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC)
	next := &recordingHandler{}
	var audits int
	var replies int

	gate := NewGate(next, Policy{Platform: "telegram"}, Options{
		Now: func() time.Time { return now },
		Audit: func(_ string, _ string, _ map[string]any) {
			audits++
		},
		Reply: func(_ context.Context, _, _ string) error {
			replies++
			return nil
		},
	})

	msg := transport.InboundMessage{Platform: "telegram", ChatID: "c1", UserID: "u1", Private: true, Addressed: true, Text: "hi"}
	for range 3 {
		if err := gate.HandleInbound(context.Background(), msg); err != nil {
			t.Fatalf("HandleInbound: %v", err)
		}
	}
	if len(next.msgs) != 0 {
		t.Fatalf("expected 0 forwarded messages, got %d", len(next.msgs))
	}
	if replies != 0 {
		t.Fatalf("expected 0 replies to denied sender, got %d", replies)
	}
	if audits != 1 {
		t.Fatalf("expected 1 deduplicated audit entry, got %d", audits)
	}
}

func TestGate_PairingClaimsAndDoesNotForward(t *testing.T) {
	now := time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC)
	next := &recordingHandler{}
	var pairedPlatform, pairedUser string
	var replies []string

	gate := NewGate(next, Policy{Platform: "telegram"}, Options{
		Now: func() time.Time { return now },
		OnPaired: func(platform, userID string) {
			pairedPlatform, pairedUser = platform, userID
		},
		Reply: func(_ context.Context, _, text string) error {
			replies = append(replies, text)
			return nil
		},
	})

	gate.StartPairing("ABCD2345", 10*time.Minute, "Paired!")
	msg := transport.InboundMessage{Platform: "telegram", ChatID: "c1", UserID: "u9", Private: true, Addressed: true, Text: " abcd2345 "}
	if err := gate.HandleInbound(context.Background(), msg); err != nil {
		t.Fatalf("HandleInbound: %v", err)
	}
	if pairedPlatform != "telegram" || pairedUser != "u9" {
		t.Fatalf("OnPaired = (%q, %q), want (telegram, u9)", pairedPlatform, pairedUser)
	}
	if len(next.msgs) != 0 {
		t.Fatalf("pairing message must not reach next handler")
	}
	if len(replies) != 1 || replies[0] != "Paired!" {
		t.Fatalf("replies = %v, want [Paired!]", replies)
	}

	// Second message after pairing window closed is denied until policy updates.
	if err := gate.HandleInbound(context.Background(), msg); err != nil {
		t.Fatalf("HandleInbound: %v", err)
	}
	if len(next.msgs) != 0 {
		t.Fatalf("expected denial before SetPolicy")
	}

	gate.SetPolicy(Policy{Platform: "telegram", AllowedUsers: []string{"u9"}})
	if err := gate.HandleInbound(context.Background(), msg); err != nil {
		t.Fatalf("HandleInbound: %v", err)
	}
	if len(next.msgs) != 1 {
		t.Fatalf("expected message forwarded after SetPolicy, got %d", len(next.msgs))
	}
}

func TestGate_PairingIgnoresGroupLocksAfterFiveAndExpires(t *testing.T) {
	now := time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC)
	next := &recordingHandler{}
	var paired int
	var ended []PairingEndReason

	gate := NewGate(next, Policy{Platform: "discord"}, Options{
		Now:            func() time.Time { return now },
		OnPaired:       func(_, _ string) { paired++ },
		OnPairingEnded: func(reason PairingEndReason) { ended = append(ended, reason) },
	})

	gate.StartPairing("ABCD2345", 10*time.Minute, "")
	// Group chat cannot claim.
	_ = gate.HandleInbound(context.Background(), transport.InboundMessage{
		Platform: "discord", ChatID: "g1", UserID: "u1", Private: false, Addressed: true, Text: "ABCD2345",
	})
	if paired != 0 {
		t.Fatalf("group chat must not claim pairing")
	}

	// 5 wrong attempts lock the window.
	for range 5 {
		_ = gate.HandleInbound(context.Background(), transport.InboundMessage{
			Platform: "discord", ChatID: "c1", UserID: "u1", Private: true, Addressed: true, Text: "WRONG",
		})
	}
	_ = gate.HandleInbound(context.Background(), transport.InboundMessage{
		Platform: "discord", ChatID: "c1", UserID: "u1", Private: true, Addressed: true, Text: "ABCD2345",
	})
	if paired != 0 {
		t.Fatalf("pairing must lock after 5 failures")
	}
	if len(ended) != 1 || ended[0] != PairingEndTooManyAttempts {
		t.Fatalf("ended = %v, want [too_many_attempts]", ended)
	}

	// Expiry.
	gate.StartPairing("WXYZ6789", 10*time.Minute, "")
	now = now.Add(11 * time.Minute)
	_ = gate.HandleInbound(context.Background(), transport.InboundMessage{
		Platform: "discord", ChatID: "c1", UserID: "u1", Private: true, Addressed: true, Text: "WXYZ6789",
	})
	if paired != 0 {
		t.Fatalf("expired pairing must not succeed")
	}
	if len(ended) != 2 || ended[1] != PairingEndExpired {
		t.Fatalf("ended = %v, want second reason expired", ended)
	}
}

func TestGate_RateLimitAndAdmitDoesNotConsumeTokens(t *testing.T) {
	now := time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC)
	next := &recordingHandler{}
	var replies int

	gate := NewGate(next, Policy{Platform: "telegram", AllowedUsers: []string{"u1"}}, Options{
		Now: func() time.Time { return now },
		Reply: func(_ context.Context, _, _ string) error {
			replies++
			return nil
		},
	})

	// Admit must not consume tokens.
	for range 20 {
		if !gate.Admit(transport.Sender{UserID: "u1", Private: true, Addressed: true}) {
			t.Fatalf("Admit unexpectedly denied authorized user")
		}
	}

	msg := transport.InboundMessage{Platform: "telegram", ChatID: "c1", UserID: "u1", Private: true, Addressed: true, Text: "hi"}
	for range 12 {
		_ = gate.HandleInbound(context.Background(), msg)
	}
	if len(next.msgs) != 10 {
		t.Fatalf("expected 10 messages admitted before rate limit, got %d", len(next.msgs))
	}
	if replies != 1 {
		t.Fatalf("expected at most 1 rate-limit reply per minute, got %d", replies)
	}

	now = now.Add(3 * time.Second)
	_ = gate.HandleInbound(context.Background(), msg)
	if len(next.msgs) != 11 {
		t.Fatalf("expected 1 refilled token after 3s, got %d", len(next.msgs))
	}
}
