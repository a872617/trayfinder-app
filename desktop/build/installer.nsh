; ===== TrayFinder 自定义 NSIS 钩子 =====
; 由 electron-builder 通过 nsis.include 默认引入（build/installer.nsh）。
; 模板已提供变量：$INSTDIR、$appExe、$newDesktopLink、$newStartMenuLink、$launchLink
; 模板已提供 define：${PRODUCT_FILENAME}、${SHORTCUT_NAME}、${MENU_FILENAME}、${UNINSTALL_FILENAME}、${APP_ID}、${APP_DESCRIPTION}

; 安装段末尾执行：补建快捷方式
!macro customInstall
  ; 兜底：确保桌面快捷方式存在（与官方 addDesktopLink 双保险，重装/被删后仍重建）
  ${IfNot} ${isNoDesktopShortcut}
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
  ${EndIf}

  ; 在开始菜单同一文件夹内补建“卸载程序”快捷方式
  !ifdef MENU_FILENAME
    CreateDirectory "$SMPROGRAMS\${MENU_FILENAME}"
    CreateShortCut "$SMPROGRAMS\${MENU_FILENAME}\卸载 ${SHORTCUT_NAME}.lnk" "$INSTDIR\${UNINSTALL_FILENAME}" "/currentuser" "$INSTDIR\${UNINSTALL_FILENAME}" 0 "" "" "卸载 ${SHORTCUT_NAME}"
  !else
    CreateShortCut "$SMPROGRAMS\卸载 ${SHORTCUT_NAME}.lnk" "$INSTDIR\${UNINSTALL_FILENAME}" "/currentuser" "$INSTDIR\${UNINSTALL_FILENAME}" 0 "" "" "卸载 ${SHORTCUT_NAME}"
  !endif
  ClearErrors
!macroend

; 卸载段开头执行：删除新增的“卸载程序”菜单快捷方式
!macro customUnInstall
  !ifdef MENU_FILENAME
    Delete "$SMPROGRAMS\${MENU_FILENAME}\卸载 ${SHORTCUT_NAME}.lnk"
  !else
    Delete "$SMPROGRAMS\卸载 ${SHORTCUT_NAME}.lnk"
  !endif
!macroend

; 独立卸载 Section：兜底延迟清理残留安装目录（应对文件占用后留下的空壳 / data 目录）
!macro customUnInstallSection
  Section "un.cleanupResidue"
    SetOutPath $TEMP
    ; 等待卸载器自身退出后，再递归删除安装目录
    ExecWait '"$WINDIR\System32\cmd.exe" /c "ping 127.0.0.1 -n 3 >nul & rmdir /s /q \"$INSTDIR\""'
  SectionEnd
!macroend
