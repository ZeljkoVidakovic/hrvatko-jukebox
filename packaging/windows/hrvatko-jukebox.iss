; Hrvatko Jukebox installer for Windows 10/11 x64.
; Build: pnpm package:win (stages the layout and fetches checksum-verified Node,
; mpv and ffmpeg), then compile this script with Inno Setup 6 (ISCC). On Linux,
; pnpm package:win -- --iscc runs ISCC under Wine.
; package-win.mjs passes /DAppVersion=<root package.json version>.
; User data lives in %APPDATA%\HrvatkoJukebox. Uninstall asks to delete it
; (default Yes). Silent uninstall deletes it too; /KEEPDATA keeps it.

#define AppName "Hrvatko Jukebox"
#ifndef AppVersion
  #define AppVersion "0.6.0"
#endif

[Setup]
AppId={{7F4C2A91-6E18-4D3B-9A55-2C8E1B70D4F6}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=Hrvatko Jukebox
VersionInfoVersion={#AppVersion}
VersionInfoProductName={#AppName}
DefaultDirName={autopf}\HrvatkoJukebox
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
OutputDir=output
OutputBaseFilename=HrvatkoJukebox-Setup-{#AppVersion}
SetupIconFile=hrvatko-jukebox.ico
Compression=lzma2/max
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
; Admin is needed for the Windows Firewall rule. The app itself runs as the
; signed-in user and keeps its data in that user's %APPDATA%.
PrivilegesRequired=admin
CloseApplications=force
WizardStyle=modern
LicenseFile=NOTICES.txt
UninstallDisplayIcon={app}\hrvatko-jukebox.ico
UninstallDisplayName={#AppName}

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: checkedonce
Name: "startup"; Description: "Start Hrvatko Jukebox in the background when I sign in to Windows (tray icon)"; Flags: unchecked

[InstallDelete]
; Replace the app code on upgrade so files removed in a newer version do not linger.
Type: filesandordirs; Name: "{app}\app"

[Files]
Source: "staging\HrvatkoJukebox\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "hrvatko-jukebox.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "reset-admin.cmd"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#AppName}"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\open-jukebox.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\hrvatko-jukebox.ico"; Comment: "Start the jukebox and open it in the browser"
Name: "{group}\{#AppName} (console, for troubleshooting)"; Filename: "{app}\hrvatko-jukebox.cmd"; WorkingDir: "{app}"; IconFilename: "{app}\hrvatko-jukebox.ico"
Name: "{group}\Keep PC awake (party mode)"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\keep-awake.ps1"""; WorkingDir: "{app}"
Name: "{group}\Reset admin password"; Filename: "{app}\reset-admin.cmd"; WorkingDir: "{app}"; IconFilename: "{app}\hrvatko-jukebox.ico"; Comment: "Clear the admin password. Music and settings stay."
Name: "{group}\Uninstall {#AppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\open-jukebox.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\hrvatko-jukebox.ico"; Tasks: desktopicon
; Same file name the tray's "Start with Windows" toggle uses, so both agree.
Name: "{userstartup}\Hrvatko Jukebox"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\start-hidden.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\hrvatko-jukebox.ico"; Tasks: startup

[Run]
; One rule for the bundled node.exe on Private networks covers the web port
; (including the 8788+ fallback) and mDNS. Old port rules from 0.1.x are removed first.
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Hrvatko Jukebox"""; Flags: runhidden waituntilterminated
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Hrvatko Jukebox mDNS"""; Flags: runhidden waituntilterminated
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Hrvatko Jukebox"" dir=in action=allow program=""{app}\node\node.exe"" enable=yes profile=private"; StatusMsg: "Allowing Hrvatko Jukebox on private networks..."; Flags: runhidden waituntilterminated
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Hrvatko Jukebox HTTP 80"" dir=in action=allow protocol=TCP localport=80 enable=yes profile=private"; StatusMsg: "Allowing port 80..."; Flags: runhidden waituntilterminated
Filename: "{sys}\netsh.exe"; Parameters: "http add urlacl url=http://+:80/ user=""Everyone"""; Flags: runhidden waituntilterminated
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -Command ""$p='{win}\System32\drivers\etc\hosts'; $line='127.0.0.1 hrvatkojukebox'; if (-not (Select-String -Path $p -Pattern 'hrvatkojukebox' -Quiet -ErrorAction SilentlyContinue)) {{ Add-Content -Path $p -Value $line }}"""; Flags: runhidden waituntilterminated
Filename: "{sys}\wscript.exe"; Parameters: """{app}\open-jukebox.vbs"""; WorkingDir: "{app}"; Description: "Start Hrvatko Jukebox and open it in the browser"; Flags: nowait postinstall skipifsilent runasoriginaluser

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -Command ""Get-Process node,mpv,ffmpeg -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -like '{app}\*' } | Stop-Process -Force"""; Flags: runhidden waituntilterminated; RunOnceId: "StopHrvatkoHost"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Hrvatko Jukebox"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveHrvatkoRule"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Hrvatko Jukebox mDNS"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveHrvatkoMdns"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Hrvatko Jukebox HTTP 80"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveHrvatkoHttp80"
Filename: "{sys}\netsh.exe"; Parameters: "http delete urlacl url=http://+:80/"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveHrvatkoUrlAcl"
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -Command ""$p='{win}\System32\drivers\etc\hosts'; if (Test-Path $p) {{ (Get-Content $p) | Where-Object {{ $_ -notmatch 'hrvatkojukebox' }} | Set-Content $p }}"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveHrvatkoHosts"

[UninstallDelete]
Type: files; Name: "{userstartup}\Hrvatko Jukebox.lnk"
Type: dirifempty; Name: "{app}"

[Code]
var
  DeleteUserData: Boolean;

function CmdLineParamExists(const Param: String): Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
    if CompareText(ParamStr(I), Param) = 0 then
    begin
      Result := True;
      Exit;
    end;
end;

function InitializeUninstall: Boolean;
begin
  Result := True;
  if CmdLineParamExists('/KEEPDATA') then
    DeleteUserData := False
  else if UninstallSilent then
    DeleteUserData := True
  else
    DeleteUserData := MsgBox('Also delete accounts, passwords and settings? (Your music files are kept.)', mbConfirmation, MB_YESNO) = IDYES;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usPostUninstall) and DeleteUserData then
    DelTree(ExpandConstant('{userappdata}\HrvatkoJukebox'), True, True, True);
end;

// Stop a running host (node.exe) and its mpv/ffmpeg children from this install
// folder before files are replaced, so locked files do not block an upgrade.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  if DirExists(ExpandConstant('{app}\node')) then
    Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
      '-NoProfile -ExecutionPolicy Bypass -Command "Get-Process node,mpv,ffmpeg -ErrorAction SilentlyContinue | Where-Object { $_.Path -like ''' + ExpandConstant('{app}') + '\*'' } | Stop-Process -Force"',
      '', SW_HIDE, ewWaitUntilTerminated, Code);
  Result := '';
end;
