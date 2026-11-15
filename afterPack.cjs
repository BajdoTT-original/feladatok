// ikon + verzióadatok beírása a Feladatok.exe-be (wine nélkül)
const path = require('path'), fs = require('fs');
exports.default = async ctx => {
  if (ctx.electronPlatformName !== 'win32') { fs.rmSync(path.join(ctx.appOutDir, 'resources', 'default_app.asar'), { force: true }); return; }
  const R = require('resedit');
  const exePath = path.join(ctx.appOutDir, 'Feladatok.exe');
  const exe = R.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const res = R.NtExecutableResource.from(exe);
  const ico = R.Data.IconFile.from(fs.readFileSync(path.join(__dirname, 'build', 'icon.ico')));
  const g = R.Resource.IconGroupEntry.fromEntries(res.entries)[0];
  R.Resource.IconGroupEntry.replaceIconsForResource(res.entries, g.id, g.lang, ico.icons.map(i => i.data));
  const vi = R.Resource.VersionInfo.fromEntries(res.entries)[0];
  const v = ctx.packager.appInfo.version.split('.').map(Number);
  for (const l of vi.getAllLanguagesForStringValues()) vi.setStringValues(l, { FileDescription: 'Feladatok', ProductName: 'Feladatok', CompanyName: 'Bajdó', OriginalFilename: 'Feladatok.exe', InternalName: 'Feladatok', LegalCopyright: '© Bajdó', ProductVersion: v.join('.'), FileVersion: v.join('.') });
  vi.setFileVersion(v[0], v[1], v[2], 0); vi.setProductVersion(v[0], v[1], v[2], 0);
  vi.outputToResourceEntries(res.entries); res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  fs.rmSync(path.join(ctx.appOutDir, 'resources', 'default_app.asar'), { force: true });
  // WebGPU/Vulkan szoftveres részek – az appnak nem kellenek, így a telepítő 100 MB alá fér
  for (const f of ['dxcompiler.dll', 'dxil.dll', 'vk_swiftshader.dll', 'vk_swiftshader_icd.json', 'vulkan-1.dll']) fs.rmSync(path.join(ctx.appOutDir, f), { force: true });
  console.log('  • afterPack: ikon + verzió beírva', v.join('.'));
};
