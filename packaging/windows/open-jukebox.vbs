' Desktop shortcut target. Starts the host hidden, then opens the UI.
Option Explicit

Dim shell, fso, root
Set shell = CreateObject("Wscript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = root
shell.Run "wscript.exe """ & root & "\start-hidden.vbs""", 0, False
WScript.Sleep 2000
shell.Run "http://localhost:8787", 1, False
