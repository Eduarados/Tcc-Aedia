const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = __dirname;
const packagePath = path.join(root, 'package.json');
const mode = process.argv[2];
const versions = {
  expo: '54.0.38',
  'expo-screen-orientation': '9.0.9',
  'expo-status-bar': '3.0.9',
  react: '19.1.0',
  'react-dom': '19.1.0',
  'react-native': '0.81.5',
  'react-native-web': '0.21.0',
  '@react-native-async-storage/async-storage': '2.2.0',
  'expo-notifications': '0.32.17',
  'expo-speech': '14.0.8',
  'expo-speech-recognition': '3.1.3',
  'expo-dev-client': '6.0.21',
  'expo-constants': '18.0.14',
  'expo-updates': '29.0.20',
  'react-native-safe-area-context': '5.6.0',
  'expo-build-properties': '1.0.10',
  'expo-image-picker': '17.0.11',
  'expo-image-manipulator': '14.0.8',
  'expo-audio': '1.1.1',
  'expo-asset': '12.0.14',
  'expo-file-system': '19.0.24',
  'expo-image-loader': '6.0.0'
};
try {
  if (mode === 'align') {
    const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    if (pkg.name !== 'aedia' || !/^~?\^?54\./.test(pkg.dependencies?.expo || '')) throw new Error('Projeto AEDIA com Expo SDK 54 nao identificado. Nenhum arquivo alterado.');
    const backup = fs.mkdtempSync(path.join(path.dirname(root), 'backup-dependencias-'));
    fs.copyFileSync(packagePath, path.join(backup, 'package.json'));
    const lock = path.join(root, 'package-lock.json');
    if (fs.existsSync(lock)) fs.copyFileSync(lock, path.join(backup, 'package-lock.json'));
    for (const [name, version] of Object.entries(versions)) {
      pkg.dependencies[name] = version;
      if (pkg.devDependencies && Object.hasOwn(pkg.devDependencies, name)) delete pkg.devDependencies[name];
    }
    fs.writeFileSync(packagePath, JSON.stringify(pkg, null, 2) + '\n');
    if (fs.existsSync(lock)) fs.unlinkSync(lock);
    console.log('Versoes SDK 54 alinhadas. Backup: ' + backup);
  } else if (mode === 'check') {
    const expoDir = path.dirname(require.resolve('expo/package.json', { paths: [root] }));
    const out = execFileSync(process.execPath, [path.join(expoDir, 'bin', 'autolinking'), 'resolve', '--platform', 'android', '--json'], { cwd: root, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
    const data = JSON.parse(out);
    if (!Array.isArray(data.modules)) throw new Error('Saida de autolinking inesperada.');
    let bad = 0;
    for (const [i, mod] of data.modules.entries()) {
      for (const project of mod.projects || []) {
        const pub = project.publication;
        if (pub && (typeof pub.version !== 'string' || !pub.version.trim())) {
          console.error(`ERRO modules[${i}]: ${mod.packageName} / ${project.name} - publication.version ausente ou invalida`);
          console.error(JSON.stringify(pub));
          bad++;
        }
      }
    }
    if (bad) process.exitCode = 1;
    else console.log(`Autolinking Android: ${data.modules.length} modulos conferidos, sem publication.version ausente.`);
  } else throw new Error('Modo invalido.');
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
