Option Explicit
Dim args, i, cmd, sh
Set args = WScript.Arguments
If args.Count < 1 Then WScript.Quit 1
cmd = """" & Replace(args(0), """", """""") & """"
For i = 1 To args.Count - 1
  cmd = cmd & " """ & Replace(args(i), """", """""") & """"
Next
Set sh = CreateObject("WScript.Shell")
sh.Run cmd, 0, False
