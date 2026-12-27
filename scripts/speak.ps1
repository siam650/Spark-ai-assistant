$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
$reader = [System.IO.StreamReader]::new([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)
try {
  $text = $reader.ReadToEnd()
} finally {
  $reader.Dispose()
}
if ([string]::IsNullOrWhiteSpace($text)) {
  exit 0
}
$text = ($text -replace '[\x00-\x1F\x7F]+', ' ').Trim()
if ($text.Length -gt 500) {
  $text = $text.Substring(0, 500)
}
if ([string]::IsNullOrWhiteSpace($text)) {
  exit 0
}
$synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
  $synth.Speak($text)
} finally {
  $synth.Dispose()
}
