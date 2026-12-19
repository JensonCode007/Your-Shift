$image='sha256:12ffb3678e7646a58378dbf87c221a47c44379e07cce488446bd14a52bf3c5c0'
$cfg=(New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('docker-check-'+[guid]::NewGuid()))).FullName
function Invoke-WorkerCheck {$input | docker --config $cfg --host npipe:////./pipe/dockerDesktopLinuxEngine run --rm --pull=never --init --read-only --network=none --cap-drop=ALL --security-opt=no-new-privileges --pids-limit=128 --cpus=2 --memory=1g --memory-swap=1g --tmpfs /tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777 --user 1000:1000 --log-driver=none --interactive @args}
try {
$result = Get-Content -Raw (Join-Path $PSScriptRoot 'probe-external.mjs') | Invoke-WorkerCheck --entrypoint /usr/local/bin/node $image --input-type=module -
if ($LASTEXITCODE -ne 0 -or !$result) {throw 'Offline probe failed'}
$result
} finally { [IO.Directory]::Delete($cfg, $false) }
