Unicode true
Name "次品 Color Tray 查找系统"
VIProductVersion "1.1.0.0"
VIAddVersionKey "ProductName" "次品 Color Tray 查找系统"
VIAddVersionKey "FileVersion" "1.1.0"
Icon "build/icon.ico"
UninstallIcon "build/icon.ico"
OutFile "dist/次品ColorTray查找系统_1.1.0_setup.exe"
InstallDir "$LOCALAPPDATA\Programs\次品 Color Tray 查找系统"
InstallDirRegKey HKCU "Software\TrayFinder" "InstallDir"
RequestExecutionLevel user
ShowInstDetails show
ShowUninstDetails show

!include "MUI2.nsh"
!define MUI_ABORTWARNING
!define MUI_ICON "build/icon.ico"
!define MUI_UNICON "build/icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\次品 Color Tray 查找系统.exe"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"

!define APP_EXE "次品 Color Tray 查找系统.exe"
!define APP_DIR "次品 Color Tray 查找系统"

Section "安装" SecInstall
  SetShellVarContext current
  ; 清理旧版本残留
  RMDir /r "$INSTDIR"
  ; 输出目录必须先于 File 设置，/r 会在其下重建 locales/resources 子目录树
  SetOutPath "$INSTDIR"
  File /r "dist/win-unpacked\*"

  ; 卸载器
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; 开始菜单快捷方式
  CreateDirectory "$SMPROGRAMS\${APP_DIR}"
  CreateShortCut "$SMPROGRAMS\${APP_DIR}\${APP_DIR}.lnk" "$INSTDIR\${APP_EXE}" "" "build/icon.ico"
  ; 桌面快捷方式
  CreateShortCut "$DESKTOP\${APP_DIR}.lnk" "$INSTDIR\${APP_EXE}" "" "build/icon.ico"

  ; 记录安装目录
  WriteRegStr HKCU "Software\TrayFinder" "InstallDir" "$INSTDIR"
SectionEnd

Section "卸载" SecUninstall
  SetShellVarContext current
  ; 删除快捷方式
  Delete "$SMPROGRAMS\${APP_DIR}\${APP_DIR}.lnk"
  RMDir "$SMPROGRAMS\${APP_DIR}"
  Delete "$DESKTOP\${APP_DIR}.lnk"
  ; 删除程序文件（保留用户数据：本应用数据在云端/浏览器存储，安装目录可整体清除）
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\TrayFinder"
SectionEnd
