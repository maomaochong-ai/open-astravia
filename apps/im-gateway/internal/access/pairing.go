package access

import (
	"crypto/subtle"
	"strings"
	"time"
)

const maxPairingFailures = 5

type PairingEndReason string

const (
	PairingEndExpired         PairingEndReason = "expired"
	PairingEndTooManyAttempts PairingEndReason = "too_many_attempts"
	PairingEndCancelled       PairingEndReason = "cancelled"
)

type Pairing struct {
	active       bool
	code         string
	confirmReply string
	expires      time.Time
	failures     int
}

func (p *Pairing) Start(code string, ttl time.Duration, confirmReply string, now time.Time) {
	p.active = true
	p.code = strings.ToUpper(strings.TrimSpace(code))
	p.confirmReply = confirmReply
	p.expires = now.Add(ttl)
	p.failures = 0
}

func (p *Pairing) Cancel() bool {
	if !p.active {
		return false
	}
	p.reset()
	return true
}

func (p *Pairing) Active() bool {
	return p.active
}

func (p *Pairing) ConfirmReply() string {
	return p.confirmReply
}

// TryClaim validates a DM message against the active pairing window.
// Returns (claimed, endedReason). If endedReason is non-empty, the window was closed.
func (p *Pairing) TryClaim(text string, now time.Time) (bool, PairingEndReason) {
	if !p.active {
		return false, ""
	}
	if !now.Before(p.expires) {
		p.reset()
		return false, PairingEndExpired
	}
	candidate := strings.ToUpper(strings.TrimSpace(text))
	if len(candidate) == len(p.code) && subtle.ConstantTimeCompare([]byte(candidate), []byte(p.code)) == 1 {
		p.reset()
		return true, ""
	}
	p.failures++
	if p.failures >= maxPairingFailures {
		p.reset()
		return false, PairingEndTooManyAttempts
	}
	return false, ""
}

func (p *Pairing) reset() {
	p.active = false
	p.code = ""
	p.confirmReply = ""
	p.expires = time.Time{}
	p.failures = 0
}
