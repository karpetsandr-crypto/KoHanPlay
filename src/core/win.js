// Обёртки над PowerShell (только Windows): реестр и список процессов

const { execFile } = require('child_process');

const PREFIX = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; $ProgressPreference="SilentlyContinue"; ';

function psRun(script, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      reject(new Error('Только для Windows'));
      return;
    }
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PREFIX + script],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout) => (err ? reject(err) : resolve(stdout))
    );
  });
}

async function psJson(script) {
  try {
    const out = (await psRun(script)).trim();
    return out ? JSON.parse(out) : null;
  } catch {
    return null;
  }
}

async function readSteamRoots() {
  const res = await psJson(
    "@((Get-ItemProperty 'HKCU:\\Software\\Valve\\Steam' -ErrorAction SilentlyContinue).SteamPath, " +
      "(Get-ItemProperty 'HKLM:\\SOFTWARE\\WOW6432Node\\Valve\\Steam' -ErrorAction SilentlyContinue).InstallPath) | " +
      'Where-Object { $_ } | ConvertTo-Json -Compress'
  );
  if (!res) return [];
  return (Array.isArray(res) ? res : [res]).filter((x) => typeof x === 'string');
}

async function readGogGames() {
  const res = await psJson(
    "$r=@(Get-ChildItem 'HKLM:\\SOFTWARE\\WOW6432Node\\GOG.com\\Games' -ErrorAction SilentlyContinue | ForEach-Object { " +
      '$p=Get-ItemProperty $_.PSPath; [pscustomobject]@{gameID=$p.gameID;gameName=$p.gameName;exe=$p.exe;path=$p.path;' +
      'launchCommand=$p.launchCommand;workingDir=$p.workingDir} }); ConvertTo-Json -InputObject $r -Compress'
  );
  if (!res) return [];
  return Array.isArray(res) ? res : [res];
}

// [{pid, path}] для всех процессов, у которых доступен путь к exe
async function listProcesses() {
  const out = await psRun(
    'Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path } | ForEach-Object { "$($_.Id)|$($_.Path)" }'
  );
  const list = [];
  for (const line of out.split(/\r?\n/)) {
    const i = line.indexOf('|');
    if (i < 1) continue;
    const pid = parseInt(line.slice(0, i), 10);
    if (Number.isInteger(pid)) list.push({ pid, path: line.slice(i + 1).trim() });
  }
  return list;
}

module.exports = { psRun, psJson, readSteamRoots, readGogGames, listProcesses, execFile };
