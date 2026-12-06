' Starts the packaged host with a hidden window (window style 0).
' The shortcut in the Startup folder points at this file.
Option Explicit

Dim shell, fso, root, nodeExe, mainJs, command
Set shell = CreateObject("Wscript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = root
' The host finds bin\mpv.exe and bin\ffmpeg.exe next to the install itself
' (config.ts), so no environment variables are set here.

nodeExe = root & "\node\node.exe"
mainJs = root & "\app\host\dist\main.js"
command = """" & nodeExe & """ """ & mainJs & """"
shell.Run command, 0, False
