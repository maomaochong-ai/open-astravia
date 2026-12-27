package main

import (
	"strconv"

	"astravia-im-gateway/internal/access"
	"astravia-im-gateway/internal/config"
)

func policyFromSpec(spec *buildSpec) access.Policy {
	if spec == nil {
		return access.Policy{}
	}
	switch {
	case spec.Wechat != nil && spec.Wechat.Enabled:
		return access.Policy{
			Platform:     "wechat",
			AllowedUsers: spec.Wechat.AllowedUserIDs,
			GroupPolicy:  access.GroupPolicy(spec.Wechat.GroupPolicy),
		}
	case spec.Feishu != nil:
		return access.Policy{
			Platform:     "feishu",
			AllowedUsers: spec.Feishu.AllowedUserIDs,
			GroupPolicy:  access.GroupPolicy(spec.Feishu.GroupPolicy),
		}
	case spec.Telegram != nil:
		users := make([]string, 0, len(spec.Telegram.AllowedUserIDs))
		for _, id := range spec.Telegram.AllowedUserIDs {
			users = append(users, strconv.FormatInt(id, 10))
		}
		return access.Policy{
			Platform:     "telegram",
			AllowedUsers: users,
			GroupPolicy:  access.GroupPolicy(spec.Telegram.GroupPolicy),
		}
	case spec.Slack != nil:
		return access.Policy{
			Platform:     "slack",
			AllowedUsers: spec.Slack.AllowedUserIDs,
			GroupPolicy:  access.GroupPolicy(spec.Slack.GroupPolicy),
		}
	case spec.Discord != nil:
		return access.Policy{
			Platform:     "discord",
			AllowedUsers: spec.Discord.AllowedUserIDs,
			GroupPolicy:  access.GroupPolicy(spec.Discord.GroupPolicy),
		}
	case spec.Signal != nil:
		return access.Policy{
			Platform:     "signal",
			AllowedUsers: spec.Signal.AllowedNumbers,
			GroupPolicy:  access.GroupPolicy(spec.Signal.GroupPolicy),
		}
	case spec.Whatsapp != nil && spec.Whatsapp.Enabled:
		return access.Policy{
			Platform:     "whatsapp",
			AllowedUsers: spec.Whatsapp.AllowedNumbers,
			GroupPolicy:  access.GroupPolicy(spec.Whatsapp.GroupPolicy),
		}
	case spec.IMessage != nil && spec.IMessage.Enabled:
		return access.Policy{
			Platform:     "imessage",
			AllowedUsers: spec.IMessage.AllowedHandles,
			GroupPolicy:  access.GroupPolicy(spec.IMessage.GroupPolicy),
		}
	default:
		return access.Policy{}
	}
}

func policyFromConfig(cfg *config.Config) access.Policy {
	if cfg == nil {
		return access.Policy{}
	}
	switch cfg.Transport.Name {
	case config.TransportMock:
		if cfg.Transport.Mock == nil {
			return access.Policy{Platform: "mock"}
		}
		return access.Policy{
			Platform:     "mock",
			AllowedUsers: cfg.Transport.Mock.AllowedUserIDs,
			GroupPolicy:  access.GroupPolicy(cfg.Transport.Mock.GroupPolicy),
		}
	case config.TransportFeishu:
		if cfg.Transport.Feishu == nil {
			return access.Policy{Platform: "feishu"}
		}
		return access.Policy{
			Platform:     "feishu",
			AllowedUsers: cfg.Transport.Feishu.AllowedUserIDs,
			GroupPolicy:  access.GroupPolicy(cfg.Transport.Feishu.GroupPolicy),
		}
	case config.TransportWechat:
		if cfg.Transport.Wechat == nil {
			return access.Policy{Platform: "wechat"}
		}
		return access.Policy{
			Platform:     "wechat",
			AllowedUsers: cfg.Transport.Wechat.AllowedUserIDs,
			GroupPolicy:  access.GroupPolicy(cfg.Transport.Wechat.GroupPolicy),
		}
	case config.TransportTelegram:
		if cfg.Transport.Telegram == nil {
			return access.Policy{Platform: "telegram"}
		}
		users := make([]string, 0, len(cfg.Transport.Telegram.AllowedUserIDs))
		for _, id := range cfg.Transport.Telegram.AllowedUserIDs {
			users = append(users, strconv.FormatInt(id, 10))
		}
		return access.Policy{
			Platform:     "telegram",
			AllowedUsers: users,
			GroupPolicy:  access.GroupPolicy(cfg.Transport.Telegram.GroupPolicy),
		}
	case config.TransportSlack:
		if cfg.Transport.Slack == nil {
			return access.Policy{Platform: "slack"}
		}
		return access.Policy{
			Platform:     "slack",
			AllowedUsers: cfg.Transport.Slack.AllowedUserIDs,
			GroupPolicy:  access.GroupPolicy(cfg.Transport.Slack.GroupPolicy),
		}
	case config.TransportDiscord:
		if cfg.Transport.Discord == nil {
			return access.Policy{Platform: "discord"}
		}
		return access.Policy{
			Platform:     "discord",
			AllowedUsers: cfg.Transport.Discord.AllowedUserIDs,
			GroupPolicy:  access.GroupPolicy(cfg.Transport.Discord.GroupPolicy),
		}
	case config.TransportSignal:
		if cfg.Transport.Signal == nil {
			return access.Policy{Platform: "signal"}
		}
		return access.Policy{
			Platform:     "signal",
			AllowedUsers: cfg.Transport.Signal.AllowedNumbers,
			GroupPolicy:  access.GroupPolicy(cfg.Transport.Signal.GroupPolicy),
		}
	case config.TransportWhatsapp:
		if cfg.Transport.Whatsapp == nil {
			return access.Policy{Platform: "whatsapp"}
		}
		return access.Policy{
			Platform:     "whatsapp",
			AllowedUsers: cfg.Transport.Whatsapp.AllowedNumbers,
			GroupPolicy:  access.GroupPolicy(cfg.Transport.Whatsapp.GroupPolicy),
		}
	case config.TransportIMessage:
		if cfg.Transport.IMessage == nil {
			return access.Policy{Platform: "imessage"}
		}
		return access.Policy{
			Platform:     "imessage",
			AllowedUsers: cfg.Transport.IMessage.AllowedHandles,
			GroupPolicy:  access.GroupPolicy(cfg.Transport.IMessage.GroupPolicy),
		}
	default:
		return access.Policy{Platform: string(cfg.Transport.Name)}
	}
}
