$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Speech
$synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$reader = [System.IO.StreamReader]::new(
  [Console]::OpenStandardInput(),
  [System.Text.Encoding]::UTF8
)
$writer = [Console]::Out
$pendingId = $null

function Write-ProtocolLine([string]$line) {
  $writer.WriteLine($line)
  $writer.Flush()
}

try {
  Write-ProtocolLine "READY"
  $readTask = $reader.ReadLineAsync()

  while ($true) {
    try {
      if ($pendingId -ne $null -and
          $synth.State -eq [System.Speech.Synthesis.SynthesizerState]::Ready) {
        Write-ProtocolLine "DONE $pendingId"
        $pendingId = $null
      }

      if (-not $readTask.IsCompleted) {
        Start-Sleep -Milliseconds 20
        continue
      }

      $readFailed = $false
      try {
        $line = $readTask.GetAwaiter().GetResult()
      } catch {
        $readFailed = $true
      }
      if ($readFailed) {
        $readTask = $reader.ReadLineAsync()
        continue
      }
      if ($null -eq $line) {
        break
      }

      try {
        if ($line -ceq "STOP") {
          $synth.SpeakAsyncCancelAll()
          if ($pendingId -ne $null) {
            Write-ProtocolLine "DONE $pendingId"
            $pendingId = $null
          }
        } elseif ($line -cmatch '^SAY ([0-9]+) ([A-Za-z0-9+/=]*)$') {
          $id = 0
          $encoded = $Matches[2]
          if ($encoded.Length -le 4096 -and
              [int]::TryParse($Matches[1], [ref]$id) -and $id -gt 0) {
            try {
              $bytes = [Convert]::FromBase64String($encoded)
              $text = [System.Text.Encoding]::UTF8.GetString($bytes)
              $text = ($text -replace '[\x00-\x1F\x7F]+', ' ').Trim()
              if ($text.Length -gt 500) {
                $text = $text.Substring(0, 500)
              }

              if ([string]::IsNullOrWhiteSpace($text)) {
                Write-ProtocolLine "DONE $id"
              } else {
                if ($pendingId -ne $null) {
                  $synth.SpeakAsyncCancelAll()
                  Write-ProtocolLine "DONE $pendingId"
                  $pendingId = $null
                }
                $synth.SpeakAsync($text) | Out-Null
                $pendingId = $id
              }
            } catch {
              # Invalid base64 or an invalid utterance is ignored.
            }
          }
        }
      } catch {
        # A malformed or otherwise unusable command must not stop the worker.
      }

      $readTask = $reader.ReadLineAsync()
    } catch {
      Start-Sleep -Milliseconds 20
    }
  }
} finally {
  try {
    $synth.Dispose()
  } finally {
    $reader.Dispose()
  }
}
