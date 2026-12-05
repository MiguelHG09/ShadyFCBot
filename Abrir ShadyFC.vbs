Set WshShell = CreateObject("WScript.Shell")
Set FSO = CreateObject("Scripting.FileSystemObject")
strDir = FSO.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = strDir

If Not FSO.FolderExists(strDir & "\data") Then
    FSO.CreateFolder(strDir & "\data")
End If

If Not FSO.FolderExists(strDir & "\models") Then
    FSO.CreateFolder(strDir & "\models")
End If

' Si se descargo limpio desde GitHub por primera vez sin carpeta runtime, la prepara automaticamente
If (Not FSO.FileExists(strDir & "\runtime\node\node.exe")) Or (Not FSO.FileExists(strDir & "\runtime\llm\llama-server.exe")) Then
    intSetup = WshShell.Run("powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & strDir & "\scripts\ensure-runtime.ps1""", 1, True)
End If

intRunning = WshShell.Run("cmd /c netstat -ano | findstr "":3847 "" | findstr ""LISTENING""", 0, True)
If intRunning <> 0 Then
    strNode = strDir & "\runtime\node\node.exe"
    If Not FSO.FileExists(strNode) Then
        strNode = "node"
    End If

    strScript = strDir & "\dist-server\server.cjs"
    If Not FSO.FileExists(strScript) Then
        strScript = strDir & "\dist-server\index.js"
    End If

    strCmd = "cmd /c """"" & strNode & """ """ & strScript & """ > """ & strDir & "\data\server.log"" 2>&1"""
    WshShell.Run strCmd, 0, False

    For i = 1 To 20
        WScript.Sleep 500
        intCheck = WshShell.Run("cmd /c netstat -ano | findstr "":3847 "" | findstr ""LISTENING""", 0, True)
        If intCheck = 0 Then Exit For
    Next

    If intCheck <> 0 Then
        MsgBox "El servidor ShadyFC no pudo iniciar. Revisa data\server.log", 16, "ShadyFC"
        WScript.Quit 1
    End If
End If

On Error Resume Next
WshShell.Run "msedge --app=http://127.0.0.1:3847", 1, False
If Err.Number <> 0 Then
    WshShell.Run "http://127.0.0.1:3847", 1, False
End If
