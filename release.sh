#!/usr/bin/env bash
# Új verzió kiadása:  ./release.sh 1.2.1 "Mi változott"
# Megépíti a Windows telepítőt + app-csomagot, és feltölti az `updates` ágra (onnan frissülnek az appok).
set -euo pipefail
VER="$1"; NOTES="${2:-}"
cd "$(dirname "$0")"
node -e "const f='package.json',p=require('./'+f);p.version='$VER';require('fs').writeFileSync(f,JSON.stringify(p,null,2)+'\n')"
export WINEDEBUG=-all WINEPREFIX=${WINEPREFIX:-$HOME/.wine32} WINEARCH=win32
rm -rf dist && npx electron-builder --win --x64 --publish never
OUT=$(mktemp -d)
cp dist/win-unpacked/resources/app.asar "$OUT/app-$VER.asar"
cp dist/Feladatok-Setup.exe "$OUT/Feladatok-Setup.exe"
RUNTIME=$(node -p "require('./package.json').build.electronVersion")
node -e '
const fs=require("fs"),c=require("crypto"),[out,ver,notes,rt]=process.argv.slice(1);
const h=f=>{const b=fs.readFileSync(out+"/"+f);return{file:f,sha512:c.createHash("sha512").update(b).digest("base64"),size:b.length}};
fs.writeFileSync(out+"/version.json",JSON.stringify({version:ver,runtime:rt,notes,date:new Date().toISOString(),asar:h("app-"+ver+".asar"),installer:h("Feladatok-Setup.exe")},null,1));
' "$OUT" "$VER" "$NOTES" "$RUNTIME"
W=$(mktemp -d); git worktree add --detach "$W" >/dev/null
( cd "$W" && git checkout -q --orphan updates && git rm -rqf . >/dev/null 2>&1 || true
  cp "$OUT"/* . && printf '# Feladatok – frissítési csatorna\n\nLetöltés: [Feladatok-Setup.exe](Feladatok-Setup.exe)\n' > README.md
  git add -A && git -c user.name="Bajdó" -c user.email="noreply@users.noreply.github.com" commit -qm "Feladatok v$VER" \
  && git -c push.negotiate=true push -f origin updates )
git worktree remove --force "$W"
git add package.json && git -c user.name="Bajdó" -c user.email="noreply@users.noreply.github.com" commit -qm "v$VER" || true
echo "Kész: v$VER"
