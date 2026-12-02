const {spawnSync}=require('node:child_process');
const path=require('node:path');
const cli=path.join(path.dirname(require.resolve('expo/package.json')),'bin','cli');
const result=spawnSync(process.execPath,[cli,'start','--dev-client',...process.argv.slice(2)],{stdio:'inherit',env:{...process.env,APP_VARIANT:'development'}});
process.exitCode=result.status??1;
