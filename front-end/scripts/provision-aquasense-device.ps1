param(
  [Parameter(Mandatory = $true)]
  [string]$ComPort,

  [Parameter(Mandatory = $true)]
  [string]$DeviceName,

  [string]$DeviceId,

  [SecureString]$AccessToken
)

$ErrorActionPreference = 'Stop'
$frontEndRoot = Split-Path -Parent $PSScriptRoot
Set-Location $frontEndRoot

$envMap = @{}
Get-Content '.env' -ErrorAction SilentlyStop | ForEach-Object {
  if ($_ -match '^([^#][^=]*)=(.*)$') {
    $envMap[$Matches[1].Trim()] = $Matches[2].Trim().Trim('"', "'")
  }
}

$supabaseUrl = $envMap['EXPO_PUBLIC_SUPABASE_URL']
$anonKey = $envMap['EXPO_PUBLIC_SUPABASE_ANON_KEY']
if (-not $supabaseUrl -or -not $anonKey) {
  throw 'Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY in front-end/.env.'
}

if (-not $AccessToken) {
  $AccessToken = Read-Host 'Paste Supabase trusted-operator access token' -AsSecureString
}
$credential = [System.Net.NetworkCredential]::new('', $AccessToken)
$accessTokenText = $credential.Password
if (-not $accessTokenText) {
  throw 'A trusted-operator access token is required.'
}

$body = @{
  action = 'provision'
  device_name = $DeviceName
}
if ($DeviceId) {
  $body.device_id = $DeviceId
}

$headers = @{
  apikey = $anonKey
  Authorization = "Bearer $accessTokenText"
  'Content-Type' = 'application/json'
}

$response = Invoke-RestMethod `
  -Uri "$supabaseUrl/functions/v1/enroll-device" `
  -Headers $headers `
  -Method Post `
  -Body ($body | ConvertTo-Json)

if (-not $response.device_id -or -not $response.device_secret) {
  throw 'The trusted provisioning service did not return the required device identity and secret.'
}

Add-Type -AssemblyName System.IO.Ports
$serial = [System.IO.Ports.SerialPort]::new($ComPort, 115200)
$serial.ReadTimeout = 3000
$serial.WriteTimeout = 3000
try {
  $serial.Open()
  Start-Sleep -Milliseconds 1200
  $serial.WriteLine("PROVISION|$($response.device_id)|$($response.device_secret)")

  $deadline = (Get-Date).AddSeconds(8)
  $ack = ''
  while ((Get-Date) -lt $deadline) {
    try {
      $ack = $serial.ReadLine().Trim()
    } catch [System.TimeoutException] {
      continue
    }
    if ($ack.StartsWith('PROVISION_OK|')) {
      break
    }
    if ($ack.StartsWith('PROVISION_FAIL|')) {
      throw "ESP32 provisioning failed: $ack"
    }
  }

  if (-not $ack.StartsWith('PROVISION_OK|')) {
    throw 'Timed out waiting for the ESP32 provisioning acknowledgment.'
  }

  $confirmBody = @{
    action = 'confirm_provisioning'
    device_id = $response.device_id
  } | ConvertTo-Json
  $confirmResponse = Invoke-RestMethod `
    -Uri "$supabaseUrl/functions/v1/enroll-device" `
    -Headers $headers `
    -Method Post `
    -Body $confirmBody
  if ($confirmResponse.status -ne 'provisioned') {
    throw 'Supabase did not confirm the ESP32 provisioning session.'
  }

  $qrPayload = if ($response.qr_payload) {
    $response.qr_payload
  } else {
    "aquasense://device/v1/$($response.device_id)"
  }
} finally {
  if ($serial.IsOpen) {
    $serial.Close()
  }
  $serial.Dispose()
  $accessTokenText = ''
  $response.device_secret = ''
}

[pscustomobject]@{
  device_id = $response.device_id
  qr_payload = $qrPayload
  status = 'Provisioned'
} | ConvertTo-Json -Compress
