' Starts the packaged host with a hidden window (window style 0).
' The shortcut in the Startup folder points at this file.
Option Explicit

Dim shell, fso, root, nodeExe, mainJs, command
Set shell = CreateObject("Wscript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = root
shell.Environment("PROCESS")("MPV_PATH") = root & "\bin\mpv.exe"
shell.Environment("PROCESS")("FFMPEG_PATH") = root & "\bin\ffmpeg.exe"

nodeExe = root & "\node\node.exe"
mainJs = root & "\app\host\dist\main.js"
command = """" & nodeExe & """ """ & mainJs & """"
shell.Run command, 0, False
