# Feladatok

Napi feladatkezelő Windowsra: **Fő feladat / Napi feladat / Kiosztott munka**.

## ⬇️ Letöltés

**[Feladatok-Setup.exe letöltése](https://github.com/BajdoTT-original/feladatok/raw/updates/Feladatok-Setup.exe)**

Telepítés: futtasd a letöltött fájlt. Ha a Windows SmartScreen figyelmeztet, kattints a **További információ → Futtatás mindenképp** gombra (az app nincs digitálisan aláírva).
Az app ezután **magától frissül**.

## Mit tud
- Napi nézet 3 oszlopban, határidővel, áthúzással
- A be nem fejezett feladat átkerül a következő napra
- Windows értesítés a határidő előtt
- Magyar helyesírás-ellenőrző (offline, Hunspell / Magyar Ispell)
- Indul a Windows-szal, a tálcán fut

A feladatok csak a saját gépeden tárolódnak (`%APPDATA%\Feladatok`), semmi nem kerül fel az internetre.

## Új verzió kiadása (fejlesztőknek)

`./release.sh 1.2.1 "Mi változott"` – megépíti és feltölti az `updates` ágra; az appok 2 órán belül maguktól frissülnek.
