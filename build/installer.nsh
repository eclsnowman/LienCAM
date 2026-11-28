# WO-3365: preserve the profile only on the silent update relaunch.
!ifndef LIENCAM_PROFILE_HEADER
  !macro customHeader
    !macroundef StartApp
    !define LIENCAM_PROFILE_HEADER
    !include "${BUILD_RESOURCES_DIR}\installer.nsh"
    !undef LIENCAM_PROFILE_HEADER
  !macroend
!else
  !macro StartApp
    Var /GLOBAL startAppArgs
    ${if} ${isUpdated}
      StrCpy $startAppArgs "--updated"
      ${GetParameters} $R0
      ${GetOptions} $R0 "--liencam-update-profile=" $R1
      ${if} $R1 != ""
        StrCpy $startAppArgs "$startAppArgs --liencam-update-profile=$R1"
      ${endif}
    ${else}
      StrCpy $startAppArgs ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$startAppArgs"
  !macroend
!endif
