; Hrvatko Jukebox installer for Windows 11 x64.
; On Windows: pnpm package:win, then compile this script with Inno Setup 6 (ISCC).
; Output is HrvatkoJukebox-Setup-0.1.0.exe. This script was not compiled here.
; User data stays in {%APPDATA}\HrvatkoJukebox and is not installed or deleted.

#define AppName "Hrvatko Jukebox"
#define AppVersion "0.1.0"

[Setup]
AppId={{7F4C2A91-6E18-4D3B-9A55-2C8E1B70D4F6}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=Hrvatko Jukebox
DefaultDirName={autopf}\HrvatkoJukebox
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
OutputDir=output
OutputBaseFilename=HrvatkoJukebox-Setup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin
WizardStyle=modern
LicenseFile=NOTICES.txt
UninstallDisplayIcon={app}\node\node.exe

[Tasks]
Name: "startup"; Description: "Start with Windows"
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: checkedonce

[Files]
Source: "staging\HrvatkoJukebox\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{userstartup}\Hrvatko Jukebox"; Filename: "{app}\start-hidden.vbs"; WorkingDir: "{app}"; Tasks: startup
Name: "{autodesktop}\Hrvatko Jukebox"; Filename: "{app}\open-jukebox.vbs"; WorkingDir: "{app}"; Tasks: desktopicon
Name: "{group}\Hrvatko Jukebox"; Filename: "{app}\open-jukebox.vbs"; WorkingDir: "{app}"
Name: "{group}\Uninstall {#AppName}"; Filename: "{uninstallexe}"

[Run]
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Hrvatko Jukebox"" dir=in action=allow protocol=TCP localport=8787 profile=private"; StatusMsg: "Allowing TCP 8787 on private networks..."; Flags: runhidden waituntilterminated
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Hrvatko Jukebox mDNS"" dir=in action=allow protocol=UDP localport=5353 profile=private"; StatusMsg: "Allowing mDNS on private networks..."; Flags: runhidden waituntilterminated
Filename: "{sys}\wscript.exe"; Parameters: """{app}\start-hidden.vbs"""; Description: "Start Hrvatko Jukebox"; Flags: nowait postinstall skipifsilent
Filename: "{cmd}"; Parameters: "/c ping -n 4 127.0.0.1 >nul & start """" http://localhost:8787/setup"; Description: "Open setup in the browser"; Flags: nowait postinstall skipifsilent runhidden

[UninstallRun]
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Hrvatko Jukebox"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveHrvatkoTcp"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Hrvatko Jukebox mDNS"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveHrvatkoMdns"
