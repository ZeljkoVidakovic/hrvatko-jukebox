' Desktop and Start menu shortcut target. Starts the host hidden (a second
' copy exits on its own if one is already running), then opens the UI.
' The host writes its real address to %APPDATA%\HrvatkoJukebox\host-url.txt,
' because the port can fall back past 8787 and HTTPS can be switched on.
Option Explicit

Dim shell, fso, root, urlFile, url, waited, stream, line
Set shell = CreateObject("Wscript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = root
shell.Run "wscript.exe """ & root & "\start-hidden.vbs""", 0, False

urlFile = shell.ExpandEnvironmentStrings("%APPDATA%") & "\HrvatkoJukebox\host-url.txt"
url = ""
waited = 0
WScript.Sleep 1500
Do While waited < 20000
  If fso.FileExists(urlFile) Then
    On Error Resume Next
    Set stream = fso.OpenTextFile(urlFile, 1)
    If Err.Number = 0 Then
      line = Trim(stream.ReadLine)
      stream.Close
    End If
    On Error GoTo 0
    If Left(line, 4) = "http" Then
      url = line
      Exit Do
    End If
  End If
  WScript.Sleep 500
  waited = waited + 500
Loop

If url = "" Then url = "http://localhost:8787"
shell.Run url, 1, False
