# Optional helper. Keeps the Windows session awake while this window stays open.
# It calls SetThreadExecutionState with ES_CONTINUOUS, ES_SYSTEM_REQUIRED, and
# ES_AWAYMODE_REQUIRED. Closing the window (or pressing Enter) clears that request.
#
# The installer does not run this script. It was not executed on the Linux machine
# that added it. Run it yourself during a party if the PC is set to sleep:
#   powershell -NoProfile -ExecutionPolicy Bypass -File keep-awake.ps1

$ErrorActionPreference = 'Stop'

if (-not ([System.Management.Automation.PSTypeName]'HrvatkoJukebox.Awake').Type) {
  Add-Type -Namespace HrvatkoJukebox -Name Awake -MemberDefinition @"
    [System.Runtime.InteropServices.DllImport("kernel32.dll")]
    public static extern uint SetThreadExecutionState(uint esFlags);
"@
}

# 0x80000000 ES_CONTINUOUS | 0x00000001 ES_SYSTEM_REQUIRED | 0x00000040 ES_AWAYMODE_REQUIRED
$hold = [uint32]2147483713
$release = [uint32]2147483648

[HrvatkoJukebox.Awake]::SetThreadExecutionState($hold) | Out-Null
Write-Host "The PC will stay awake while this window is open. Press Enter to release."
try {
  [void](Read-Host)
} finally {
  [HrvatkoJukebox.Awake]::SetThreadExecutionState($release) | Out-Null
  Write-Host "Sleep is allowed again."
}
