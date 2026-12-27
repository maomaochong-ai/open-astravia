package access

import (
	"strings"
	"unicode"
)

// NormalizeID canonicalizes a sender identifier according to platform rules so
// config allowlists and inbound sender IDs compare reliably.
func NormalizeID(platform, raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	switch strings.ToLower(strings.TrimSpace(platform)) {
	case "whatsapp":
		// Strip JID domain suffix if present (e.g. "8613800138000@s.whatsapp.net").
		if at := strings.IndexByte(trimmed, '@'); at >= 0 {
			trimmed = trimmed[:at]
		}
		if colon := strings.IndexByte(trimmed, ':'); colon >= 0 {
			trimmed = trimmed[:colon]
		}
		return digitsOnly(trimmed)
	case "signal":
		if strings.HasPrefix(trimmed, "+") || (len(trimmed) > 0 && unicode.IsDigit(rune(trimmed[0]))) {
			if digits := digitsOnly(trimmed); digits != "" {
				return digits
			}
		}
		return strings.ToLower(trimmed)
	case "imessage":
		return strings.ToLower(trimmed)
	default:
		return trimmed
	}
}

func digitsOnly(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
		}
	}
	return b.String()
}
