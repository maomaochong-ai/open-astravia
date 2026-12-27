package access

import (
	"strings"

	"astravia-im-gateway/internal/transport"
)

type GroupPolicy string

const (
	GroupDisabled GroupPolicy = "disabled"
	GroupMention  GroupPolicy = "mention"
)

type Policy struct {
	Platform     string
	AllowedUsers []string
	GroupPolicy  GroupPolicy
}

type Reason string

const (
	ReasonAllowed        Reason = "allowed"
	ReasonEmptyAllowlist Reason = "empty_allowlist"
	ReasonUserNotAllowed Reason = "user_not_allowed"
	ReasonGroupDisabled  Reason = "group_disabled"
	ReasonNotAddressed   Reason = "not_addressed"
	ReasonRateLimited    Reason = "rate_limited"
	ReasonPaired         Reason = "paired"
	ReasonMissingUserID  Reason = "missing_user_id"
)

type compiledPolicy struct {
	platform    string
	allowed     map[string]struct{}
	groupPolicy GroupPolicy
}

func compilePolicy(p Policy) *compiledPolicy {
	gp := p.GroupPolicy
	if gp != GroupDisabled {
		gp = GroupMention
	}
	allowed := make(map[string]struct{}, len(p.AllowedUsers))
	for _, raw := range p.AllowedUsers {
		if norm := NormalizeID(p.Platform, raw); norm != "" {
			allowed[norm] = struct{}{}
		}
	}
	return &compiledPolicy{
		platform:    p.Platform,
		allowed:     allowed,
		groupPolicy: gp,
	}
}

func (p *compiledPolicy) IsEmpty() bool {
	return len(p.allowed) == 0
}

// Decide is a pure access decision over Sender; an empty allowlist denies everyone.
func (p *compiledPolicy) Decide(s transport.Sender) Reason {
	if strings.TrimSpace(s.UserID) == "" {
		return ReasonMissingUserID
	}
	if !s.Private {
		if p.groupPolicy == GroupDisabled {
			return ReasonGroupDisabled
		}
		if !s.Addressed {
			return ReasonNotAddressed
		}
	}
	if len(p.allowed) == 0 {
		return ReasonEmptyAllowlist
	}
	if norm := NormalizeID(p.platform, s.UserID); norm != "" {
		if _, ok := p.allowed[norm]; ok {
			return ReasonAllowed
		}
	}
	for _, alias := range s.Aliases {
		if norm := NormalizeID(p.platform, alias); norm != "" {
			if _, ok := p.allowed[norm]; ok {
				return ReasonAllowed
			}
		}
	}
	return ReasonUserNotAllowed
}
