package access

import (
	"testing"

	"astravia-im-gateway/internal/transport"
)

func TestPolicyDecide(t *testing.T) {
	tests := []struct {
		name   string
		policy Policy
		sender transport.Sender
		want   Reason
	}{
		{
			name:   "empty_allowlist_private",
			policy: Policy{Platform: "telegram"},
			sender: transport.Sender{UserID: "u1", Private: true, Addressed: true},
			want:   ReasonEmptyAllowlist,
		},
		{
			name:   "listed_private",
			policy: Policy{Platform: "telegram", AllowedUsers: []string{"123"}},
			sender: transport.Sender{UserID: "123", Private: true, Addressed: true},
			want:   ReasonAllowed,
		},
		{
			name:   "unlisted_private",
			policy: Policy{Platform: "telegram", AllowedUsers: []string{"123"}},
			sender: transport.Sender{UserID: "456", Private: true, Addressed: true},
			want:   ReasonUserNotAllowed,
		},
		{
			name:   "group_not_addressed",
			policy: Policy{Platform: "discord", AllowedUsers: []string{"u1"}},
			sender: transport.Sender{UserID: "u1", Private: false, Addressed: false},
			want:   ReasonNotAddressed,
		},
		{
			name:   "group_addressed_unlisted",
			policy: Policy{Platform: "discord", AllowedUsers: []string{"u1"}},
			sender: transport.Sender{UserID: "u2", Private: false, Addressed: true},
			want:   ReasonUserNotAllowed,
		},
		{
			name:   "group_addressed_listed",
			policy: Policy{Platform: "discord", AllowedUsers: []string{"u1"}},
			sender: transport.Sender{UserID: "u1", Private: false, Addressed: true},
			want:   ReasonAllowed,
		},
		{
			name:   "group_disabled",
			policy: Policy{Platform: "discord", AllowedUsers: []string{"u1"}, GroupPolicy: GroupDisabled},
			sender: transport.Sender{UserID: "u1", Private: false, Addressed: true},
			want:   ReasonGroupDisabled,
		},
		{
			name:   "missing_user",
			policy: Policy{Platform: "telegram", AllowedUsers: []string{"123"}},
			sender: transport.Sender{UserID: "", Private: true, Addressed: true},
			want:   ReasonMissingUserID,
		},
		{
			name:   "whatsapp_normalization_and_aliases",
			policy: Policy{Platform: "whatsapp", AllowedUsers: []string{"+86 138-0013-8000"}},
			sender: transport.Sender{
				UserID:    "lid-999@lid",
				Aliases:   []string{"8613800138000"},
				Private:   true,
				Addressed: true,
			},
			want: ReasonAllowed,
		},
		{
			name:   "signal_uuid_case_insensitive",
			policy: Policy{Platform: "signal", AllowedUsers: []string{"A1B2-C3D4"}},
			sender: transport.Sender{UserID: "a1b2-c3d4", Private: true, Addressed: true},
			want:   ReasonAllowed,
		},
		{
			name:   "imessage_case_and_trim",
			policy: Policy{Platform: "imessage", AllowedUsers: []string{"Foo@iCloud.com "}},
			sender: transport.Sender{UserID: "foo@icloud.com", Private: true, Addressed: true},
			want:   ReasonAllowed,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			p := compilePolicy(tc.policy)
			if got := p.Decide(tc.sender); got != tc.want {
				t.Fatalf("Decide() = %q, want %q", got, tc.want)
			}
		})
	}
}
