' ShadyFC - abre el Panel de Control (y arranca el servidor si no esta corriendo).
' Con /inicio (lo usa "Iniciar ShadyFC al encender la PC") arranca el bot sin abrir la ventana.
Set WshShell = CreateObject("WScript.Shell")
Set FSO = CreateObject("Scripting.FileSystemObject")
strDir = FSO.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = strDir

silent = False
If WScript.Arguments.Count > 0 Then
    If LCase(WScript.Arguments(0)) = "/inicio" Then silent = True
End If

If Not FSO.FolderExists(strDir & "\data") Then
    FSO.CreateFolder(strDir & "\data")
End If

If Not FSO.FolderExists(strDir & "\models") Then
    FSO.CreateFolder(strDir & "\models")
End If

' Si se descargo limpio sin carpeta runtime, la prepara automaticamente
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

    ' --supervisor: un vigilante vuelve a abrir el servidor si llegara a cerrarse por un error
    strCmd = """" & strNode & """ """ & strScript & """ --supervisor"
    WshShell.Run strCmd, 0, False

    intCheck = 1
    For i = 1 To 40
        WScript.Sleep 500
        intCheck = WshShell.Run("cmd /c netstat -ano | findstr "":3847 "" | findstr ""LISTENING""", 0, True)
        If intCheck = 0 Then Exit For
    Next

    If intCheck <> 0 Then
        MsgBox "El servidor ShadyFC no pudo iniciar. Revisa data\server.log", 16, "ShadyFC"
        WScript.Quit 1
    End If
End If

If silent Then
    WScript.Quit 0
End If

On Error Resume Next
WshShell.Run "msedge --app=http://127.0.0.1:3847", 1, False
If Err.Number <> 0 Then
    Err.Clear
    WshShell.Run "http://127.0.0.1:3847", 1, False
End If
