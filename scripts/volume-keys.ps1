param(
  [Parameter(Mandatory)][ValidateRange(0,50)][int]$Down,
  [Parameter(Mandatory)][ValidateRange(0,50)][int]$Up
)
Add-Type -Namespace SparkVol -Name Native -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, System.UIntPtr dwExtraInfo);'
function Press([byte]$Key, [int]$Times) {
  for ($i = 0; $i -lt $Times; $i++) {
    [SparkVol.Native]::keybd_event($Key, 0, 0, [System.UIntPtr]::Zero)
    [SparkVol.Native]::keybd_event($Key, 0, 2, [System.UIntPtr]::Zero)
  }
}
Press 0xAE $Down
Press 0xAF $Up
