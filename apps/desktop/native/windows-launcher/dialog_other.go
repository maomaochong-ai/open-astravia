//go:build !windows

package main

import (
	"fmt"
	"os"
)

// 启动器只发 Windows；这里只为了能在开发机上跑 go test。
func systemUILanguageIsChinese() bool { return false }

func confirmOpenFolder(message string) bool {
	fmt.Fprintln(os.Stderr, message)
	return false
}

func openFolder(string) {}
