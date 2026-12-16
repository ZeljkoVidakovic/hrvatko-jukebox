' Desktop and Start menu shortcut target. Starts the host hidden (a second
' copy exits on its own if one is already running), then opens the starting
' page immediately. That page polls /api/health and redirects when ready.
Option Explicit

Dim shell, fso, root, starter
Set shell = CreateObject("Wscript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = root
shell.Run "wscript.exe """ & root & "\start-hidden.vbs""", 0, False

starter = root & "\starting.html"
If fso.FileExists(starter) Then
  shell.Run """" & starter & """", 1, False
Else
  shell.Run "http://hrvatkojukebox/", 1, False
End If
