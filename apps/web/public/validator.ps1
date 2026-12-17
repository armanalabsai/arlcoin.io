# ARL validator for Windows. One line installs it; after that it runs in the background, starts
# with Windows and restarts itself.
#
#   irm https://arlcoin.io/validator.ps1 | iex
#
# Everything lives in %LOCALAPPDATA%\ARL\validator. The validator key is encrypted for this
# Windows account (DPAPI) and never leaves the PC. Open "ARL Validator" from the Start menu to
# see the status, the log, to back up the key, to withdraw or to uninstall.
#
# Source: https://github.com/armanalabsai/arlcoin.io (apps/web/public/validator.ps1)

param([string]$Action = "install")

function Invoke-ArlValidator {
  param([string]$Action)

  $ErrorActionPreference = "Stop"
  $ProgressPreference = "SilentlyContinue"
  # Started from PowerShell 7, Windows PowerShell inherits a module path it cannot load from.
  if ($PSVersionTable.PSEdition -ne "Core") { $env:PSModulePath = [Environment]::GetEnvironmentVariable("PSModulePath", "Machine") }
  $Root = Join-Path $env:LOCALAPPDATA "ARL\validator"
  $App = Join-Path $Root "app"
  $KeyFile = Join-Path $Root "key.dat"
  $Log = Join-Path $Root "validator.log"
  $PidFile = Join-Path $Root "run.pid"
  $ModeFile = Join-Path $Root "mode.txt"
  $Script = Join-Path $Root "arl-validator.ps1"
  $Cli = Join-Path $App "packages\verifier\src\cli.ts"
  $Startup = Join-Path ([Environment]::GetFolderPath("Startup")) "ARL Validator.lnk"
  $Menu = Join-Path ([Environment]::GetFolderPath("Programs")) "ARL Validator.lnk"
  $Repo = "armanalabsai/arlcoin.io"
  $Ref = if ($env:ARL_VALIDATOR_REF) { $env:ARL_VALIDATOR_REF } else { "refs/heads/main" }

  function Say([string]$Text, [string]$Color = "Gray") { Write-Host $Text -ForegroundColor $Color }

  function Test-Docker {
    & cmd /c "docker version --format {{.Server.Version}} >nul 2>&1"
    return ($LASTEXITCODE -eq 0)
  }

  function Start-Docker {
    foreach ($p in @("$env:ProgramFiles\Docker\Docker\Docker Desktop.exe", "$env:LOCALAPPDATA\Programs\DockerDesktop\Docker Desktop.exe")) {
      if (Test-Path $p) { Start-Process $p; return }
    }
  }

  # Runs the verifier with the stored key in its environment. The key is never an argument.
  function Invoke-Verifier([string[]]$Arguments, [string]$LogTo) {
    $secure = Get-Content $KeyFile | ConvertTo-SecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
      $env:ARL_VALIDATOR_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
      $env:ARL_STATE_DIR = Join-Path $Root "state"
      $env:ARL_MODE = if ((Test-Path $ModeFile) -and ((Get-Content $ModeFile) -eq "queue")) { "queue" } else { "" }
      $quoted = ($Arguments | ForEach-Object { '"' + $_ + '"' }) -join " "
      if ($LogTo) { & cmd /c "node `"$Cli`" $quoted >> `"$LogTo`" 2>&1" }
      else { & cmd /c "node `"$Cli`" $quoted 2>&1" }
    } finally {
      Remove-Item Env:ARL_VALIDATOR_KEY -ErrorAction SilentlyContinue
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    }
  }

  # Safe: verification requests only, nothing can be lost. Full: job committees too.
  function Read-Mode {
    Say ""
    Say "How should your validator work?"
    Say "1  Safe (best for a home PC): it checks verification requests only. Nothing can be lost when the PC is off."
    Say "2  Full: it also sits on job committees. The PC must stay on while a job runs, or that job's bond is lost."
    $choice = Read-Host "Choose 1 or 2"
    $mode = if ($choice -eq "2") { "full" } else { "queue" }
    Set-Content -Path $ModeFile -Value $mode -Encoding ascii
  }

  function Stop-Validator {
    if (Test-Path $PidFile) {
      $id = Get-Content $PidFile
      if ($id -match "^\d+$") { & cmd /c "taskkill /PID $id /T /F >nul 2>&1" }
      Remove-Item $PidFile -ErrorAction SilentlyContinue
    }
  }

  function Start-Validator {
    Start-Process -FilePath "$env:SystemRoot\System32\conhost.exe" -WindowStyle Hidden -ArgumentList @(
      "--headless", "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$Script`"", "run")
  }

  function New-Shortcut([string]$Path, [string]$Target, [string]$Arguments, [int]$Style) {
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($Path)
    $link.TargetPath = $Target
    $link.Arguments = $Arguments
    $link.WorkingDirectory = $Root
    $link.WindowStyle = $Style
    $link.Description = "ARL validator"
    $link.Save()
  }

  switch ($Action) {

    "install" {
      Say ""
      Say "ARL VALIDATOR SETUP" "Cyan"
      Say ""

      # 1. Node.js and Docker. Both are installed here when they are missing; Docker needs one
      # restart, after which this setup continues by itself.
      $RunOnce = "HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce"
      function Test-Node {
        try { $v = (& cmd /c "node -p process.versions.node 2>nul"); if ($v) { $n = $v.Split("."); return (([int]$n[0] -gt 22) -or ([int]$n[0] -eq 22 -and [int]$n[1] -ge 18)) } } catch { }
        return $false
      }
      $winget = [bool](Get-Command winget -ErrorAction SilentlyContinue)
      if (-not (Test-Node)) {
        if (-not $winget) { Say "Node.js is needed. Install it from https://nodejs.org and run the same line again." "Yellow"; return }
        Say "Installing Node.js..."
        & winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
        $env:Path = "$env:ProgramFiles\nodejs;$env:APPDATA\npm;$env:Path"
        if (-not (Test-Node)) { Say "Node.js was not installed. Install it from https://nodejs.org and run the same line again." "Red"; return }
      }
      if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        Say "The validator runs each job inside Docker, so that a job can never touch your files." "Yellow"
        if (-not $winget) { Say "Install Docker Desktop from https://www.docker.com/products/docker-desktop, restart the PC and run the same line again." "Yellow"; return }
        Say "Docker Desktop will be installed now. By continuing you accept Docker's terms: https://www.docker.com/legal/docker-subscription-service-agreement"
        if ((Read-Host "Install Docker Desktop? (Y/N)") -notmatch "^[yY]") { Say "Nothing was installed."; return }
        & winget install -e --id Docker.DockerDesktop --accept-source-agreements --accept-package-agreements --override "install --quiet --accept-license"
        if ($LASTEXITCODE -ne 0) { Say "Docker Desktop was not installed. Install it from https://www.docker.com/products/docker-desktop, restart the PC and run the same line again." "Red"; return }
        # After the restart, this same setup runs once more by itself and finishes.
        New-Item -Path $RunOnce -Force | Out-Null
        Set-ItemProperty -Path $RunOnce -Name "ARLValidatorSetup" -Value 'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "irm https://arlcoin.io/validator.ps1 | iex"'
        Say ""
        Say "Restart the PC now. When you sign in again, this setup continues by itself." "Green"
        return
      }
      if (-not (Test-Docker)) {
        Say "Starting Docker (the first start can take a few minutes)..."
        Start-Docker
        $waited = 0
        while (-not (Test-Docker) -and $waited -lt 300) { Start-Sleep -Seconds 10; $waited += 10 }
      }

      # 2. The validator's code.
      Say "Downloading the validator..."
      New-Item -ItemType Directory -Force -Path $Root | Out-Null
      Stop-Validator
      $tmp = Join-Path $Root "download"
      if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
      New-Item -ItemType Directory -Force -Path $tmp | Out-Null
      $tar = Join-Path $tmp "code.tar.gz"
      # ARL_VALIDATOR_TARBALL: a copy of the repository archive already on disk, instead of the download.
      if ($env:ARL_VALIDATOR_TARBALL) { Copy-Item $env:ARL_VALIDATOR_TARBALL $tar }
      else { Invoke-WebRequest -UseBasicParsing -Uri "https://codeload.github.com/$Repo/tar.gz/$Ref" -OutFile $tar }
      & "$env:SystemRoot\System32\tar.exe" -xzf $tar -C $tmp --strip-components 1 "*/packages/verifier/src" "*/packages/verifier/package.json" "*/packages/protocol/src" "*/packages/protocol/package.json" "*/apps/web/public/validator.ps1"
      if ($LASTEXITCODE -ne 0 -or -not (Test-Path (Join-Path $tmp "packages\verifier\src\cli.ts"))) { Say "The download could not be unpacked. Nothing was changed." "Red"; return }
      $link = Join-Path $App "node_modules\@arl\protocol"
      if (Test-Path $link) { & cmd /c "rmdir `"$link`"" }
      if (Test-Path $App) { Remove-Item $App -Recurse -Force }
      New-Item -ItemType Directory -Force -Path $App | Out-Null
      Move-Item (Join-Path $tmp "packages") $App
      Copy-Item (Join-Path $tmp "apps\web\public\validator.ps1") $Script -Force
      Set-Content -Path (Join-Path $App "package.json") -Encoding ascii -Value '{ "name": "arl-validator", "private": true, "type": "module" }'
      # The one dependency, at the version the verifier is tested with.
      $viem = (Get-Content (Join-Path $App "packages\verifier\package.json") -Raw | ConvertFrom-Json).dependencies.viem
      $pq = (Get-Content (Join-Path $App "packages\protocol\package.json") -Raw | ConvertFrom-Json).dependencies."@noble/post-quantum"
      Remove-Item $tmp -Recurse -Force
      Push-Location $App
      try { & cmd /c "npm install viem@$viem @noble/post-quantum@$pq --save-exact --no-audit --no-fund --loglevel=error" } finally { Pop-Location }
      $installed = ($LASTEXITCODE -eq 0)
      if ($installed) {
        New-Item -ItemType Directory -Force -Path (Join-Path $App "node_modules\@arl") | Out-Null
        New-Item -ItemType Junction -Path $link -Target (Join-Path $App "packages\protocol") | Out-Null
      }
      if (-not $installed) { Say "npm could not install the validator's one dependency. Check the internet connection and run the line again." "Red"; return }

      # 3. The validator's account.
      if (-not (Test-Path $KeyFile)) {
        Say ""
        Say "A validator has its own account."
        Say "Press Enter to create a new one on this PC (recommended),"
        # Hidden input needs a real console; an unattended setup gets a new account.
        $secure = if ([Console]::IsInputRedirected) { New-Object Security.SecureString }
        else { Read-Host "or paste an existing private key (it stays hidden)" -AsSecureString }
        if ($secure.Length -eq 0) {
          $bytes = New-Object byte[] 32
          $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
          $rng.GetBytes($bytes)
          $secure = New-Object Security.SecureString
          foreach ($b in $bytes) { foreach ($c in $b.ToString("x2").ToCharArray()) { $secure.AppendChar($c) } }
          [Array]::Clear($bytes, 0, 32)
        }
        $secure | ConvertFrom-SecureString | Set-Content -Path $KeyFile -Encoding ascii
      }
      if (-not (Test-Path $ModeFile)) { Read-Mode }
      $status = Invoke-Verifier @("status")
      if ($LASTEXITCODE -ne 0) {
        Say ($status -join "`n") "Red"
        if ($status -match "ARL_VALIDATOR_KEY") { Remove-Item $KeyFile -Force; Say "That key was not accepted and was not kept. Run the line again." "Red" }
        return
      }

      # 4. Background start, now and with Windows.
      $conhost = "$env:SystemRoot\System32\conhost.exe"
      $ps = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$Script`""
      New-Shortcut $Startup $conhost "--headless $ps run" 7
      New-Shortcut $Menu "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" "-NoProfile -ExecutionPolicy Bypass -File `"$Script`" menu" 1
      Start-Validator

      Say ""
      Say "DONE. The validator is running in the background and starts with Windows." "Green"
      Say ""
      Say ($status -join "`n")
      Say ""
      Say "It needs 100 ARL or more as stake and a little ETH for gas, both on Base." "Cyan"
      Say "Send them to the validator address above. The ARL is staked for you; there is nothing else to do." "Cyan"
      Say ""
      Say "Open 'ARL Validator' from the Start menu to see the status, back up the key or withdraw."
      if ((Get-Content $ModeFile) -eq "full") { Say "Keep the PC on and awake while the validator has a job: a validator that accepts a job and does not vote in time loses that job's bond." }
    }

    # The background loop: one instance, restarts the validator when it stops.
    "run" {
      $created = $false
      $mutex = New-Object Threading.Mutex($true, "Local\ARLValidatorRun", [ref]$created)
      if (-not $created) { return }
      Set-Content -Path $PidFile -Value $PID -Encoding ascii
      try {
        # The PC does not go to sleep on idle while the validator runs.
        $awake = Add-Type -Name Power -Namespace Arl -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
        [void]$awake::SetThreadExecutionState([uint32]2147483649)
      } catch { }
      while ($true) {
        if ((Test-Path $Log) -and ((Get-Item $Log).Length -gt 5MB)) { Move-Item $Log "$Log.1" -Force }
        if (-not (Test-Docker)) { Start-Docker }
        Invoke-Verifier @("start") $Log
        Add-Content -Path $Log -Value ("{0} stopped; starting again in 30 seconds" -f (Get-Date).ToUniversalTime().ToString("o")) -Encoding ascii
        Start-Sleep -Seconds 30
      }
    }

    "menu" {
      if (-not (Test-Path $KeyFile)) { Say "The validator is not installed. Run:  irm https://arlcoin.io/validator.ps1 | iex" "Yellow"; Read-Host "Enter to close"; return }
      while ($true) {
        Clear-Host
        Say "ARL VALIDATOR" "Cyan"
        Say ""
        $running = $false
        if (Test-Path $PidFile) { $running = [bool](Get-Process -Id (Get-Content $PidFile) -ErrorAction SilentlyContinue) }
        if ($running) { Say "Running in the background." "Green" } else { Say "Stopped." "Yellow" }
        if ((Test-Path $ModeFile) -and ((Get-Content $ModeFile) -eq "queue")) { Say "Mode: Safe (verification requests only)." } else { Say "Mode: Full (job committees too)." }
        Say ((Invoke-Verifier @("status")) -join "`n")
        Say ""
        Say "1  Refresh"
        Say "2  Show the log"
        Say "3  Stop"
        Say "4  Start"
        Say "5  Back up the key"
        Say "6  Withdraw the ARL to my wallet"
        Say "7  Update to the newest version"
        Say "8  Uninstall"
        Say "9  Change the mode (Safe or Full)"
        Say "Enter  Close"
        $choice = Read-Host "Choose"
        switch ($choice) {
          "2" { if (Test-Path $Log) { Get-Content $Log -Tail 40 } else { Say "No log yet." }; Read-Host "Enter to go back" | Out-Null }
          "3" { Stop-Validator }
          "4" { Start-Validator; Start-Sleep -Seconds 2 }
          "5" {
            Say "Anyone who sees this key controls the validator's funds. Write it down and keep it offline." "Yellow"
            if ((Read-Host "Type SHOW to display it") -ceq "SHOW") {
              $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR((Get-Content $KeyFile | ConvertTo-SecureString))
              try { Say ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
              Read-Host "Enter to clear the screen" | Out-Null
            }
          }
          "6" {
            Say "This unstakes everything that no job has locked and sends all ARL of the validator account to your wallet."
            $to = (Read-Host "Your wallet address on Base (0x...)").Trim()
            if ($to -match "^0x[0-9a-fA-F]{40}$" -and (Read-Host "Send to $to ? Type YES") -ceq "YES") {
              Stop-Validator
              Say ((Invoke-Verifier @("withdraw", $to)) -join "`n")
              Say "The validator is stopped. Choose 4 to start it again."
            } else { Say "Nothing was sent." }
            Read-Host "Enter to go back" | Out-Null
          }
          "7" { Invoke-ArlValidator "install"; Read-Host "Enter to go back" | Out-Null }
          "8" { Invoke-ArlValidator "uninstall"; Read-Host "Enter to close" | Out-Null; return }
          "9" { Read-Mode; Stop-Validator; Start-Validator; Start-Sleep -Seconds 2 }
          "" { return }
        }
      }
    }

    "uninstall" {
      Say "Withdraw the ARL first (option 6): after the key is deleted nobody can reach the stake." "Yellow"
      if ((Read-Host "Remove the validator from this PC? Type YES") -cne "YES") { Say "Nothing was removed."; return }
      Stop-Validator
      Remove-Item $Startup, $Menu -ErrorAction SilentlyContinue
      foreach ($p in @($App, (Join-Path $Root "state"), $Log, "$Log.1", $ModeFile, $Script)) { if (Test-Path $p) { Remove-Item $p -Recurse -Force } }
      if ((Read-Host "Delete the key too? It cannot be recovered. Type DELETE, or Enter to keep it") -ceq "DELETE") {
        Remove-Item $KeyFile -Force -ErrorAction SilentlyContinue
        Say "Removed, with the key."
      } else {
        Say "Removed. The key is kept in $KeyFile"
      }
    }

    default { Say "Actions: install, menu, run, uninstall" }
  }
}

Invoke-ArlValidator $Action
