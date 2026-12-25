' Starts the Momobucks Print Bridge with no console window.
' Usage (from the scheduled task):
'   wscript.exe //B //NoLogo launch-hidden.vbs "C:\Program Files\nodejs\node.exe" "C:\...\apps\print-bridge\dist\index.js"
'
' Waits for node to exit and returns its exit code, so the scheduled task stays
' "Running" while the bridge runs (MultipleInstances IgnoreNew then stops the
' repeating trigger from starting a second copy) and ends when the bridge dies
' (the next trigger starts it again). Output goes to bridge.log, not a window.
Option Explicit

Dim args, shell, fso, nodeExe, entry, cmd, rc
Set args = WScript.Arguments
If args.Count < 2 Then
  WScript.Quit 2
End If

nodeExe = args(0)
entry = args(1)

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = fso.GetParentFolderName(fso.GetParentFolderName(entry))

cmd = """" & nodeExe & """ """ & entry & """"
' 0 = hidden window, True = wait for node to exit
rc = shell.Run(cmd, 0, True)
WScript.Quit rc
