package main

import (
	"os/exec"
	"syscall"
	"unsafe"
)

var (
	user32                       = syscall.NewLazyDLL("user32.dll")
	kernel32                     = syscall.NewLazyDLL("kernel32.dll")
	procMessageBoxW              = user32.NewProc("MessageBoxW")
	procGetUserDefaultUILanguage = kernel32.NewProc("GetUserDefaultUILanguage")
)

const (
	mbYesNo     = 0x00000004
	mbIconError = 0x00000010
	mbTopmost   = 0x00040000
	idYes       = 6
	langChinese = 0x04
)

func systemUILanguageIsChinese() bool {
	langID, _, _ := procGetUserDefaultUILanguage.Call()
	return langID&0x3ff == langChinese
}

func confirmOpenFolder(message string) bool {
	text, err := syscall.UTF16PtrFromString(message)
	if err != nil {
		return false
	}
	title, _ := syscall.UTF16PtrFromString("Astravia")
	result, _, _ := procMessageBoxW.Call(
		0,
		uintptr(unsafe.Pointer(text)),
		uintptr(unsafe.Pointer(title)),
		mbYesNo|mbIconError|mbTopmost,
	)
	return result == idYes
}

func openFolder(dir string) {
	_ = exec.Command("explorer.exe", dir).Start()
}
