; 只按当前用户安装：不出「为所有人安装」的选择页（应用内更新静默覆盖安装时也就不需要提权）
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend
