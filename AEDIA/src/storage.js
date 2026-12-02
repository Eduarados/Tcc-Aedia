import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import * as SQLite from 'expo-sqlite';

const keyName='aedia_sqlcipher_key_v1';
let dbPromise;
const snapshots=new Map();
let queue=Promise.resolve();
function serial(operation){const task=queue.then(operation);queue=task.catch(()=>{});return task;}
function database(){
  return dbPromise??=(async()=>{
    let key=await SecureStore.getItemAsync(keyName);
    if(!key){key=Array.from(await Crypto.getRandomBytesAsync(32),b=>b.toString(16).padStart(2,'0')).join('');await SecureStore.setItemAsync(keyName,key,{keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY});}
    if(!/^[0-9a-f]{64}$/.test(key))throw Error('Chave local inválida.');
    const db=await SQLite.openDatabaseAsync('aedia-secure.db');
    try{
      // Fail closed: an ordinary SQLite binary silently ignores PRAGMA key.
      const cipher=await db.getFirstAsync('PRAGMA cipher_version');
      if(!cipher?.cipher_version)throw Error('SQLCipher indisponível. Instale um APK 1.4.0 compilado com o plugin de criptografia.');
      await db.execAsync(`PRAGMA key = "x'${key}'";`);
      await db.getFirstAsync('SELECT count(*) FROM sqlite_master');
      await db.execAsync('PRAGMA secure_delete=ON; PRAGMA journal_mode=DELETE; CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY NOT NULL, v TEXT NOT NULL); CREATE TABLE IF NOT EXISTS progress (account TEXT NOT NULL, clientId TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(account,clientId));');
      return db;
    }catch(error){await db.closeAsync().catch(()=>{});throw error;}
  })();
}
const accountKey=(type,id)=>`${type}:${id||'anonymous'}`;
const read=(k,fallback)=>serial(async()=>{const db=await database();const row=await db.getFirstAsync('SELECT v FROM kv WHERE k=?',k);return row?JSON.parse(row.v):fallback;});
const write=(k,v)=>serial(async()=>{const db=await database();await db.runAsync('INSERT INTO kv(k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v',k,JSON.stringify(v));});
const remove=k=>serial(async()=>{const db=await database();await db.runAsync('DELETE FROM kv WHERE k=?',k);});
async function cacheFor(db,id){
  if(!snapshots.has(id)){const rows=await db.getAllAsync('SELECT clientId,value FROM progress WHERE account=?',id);snapshots.set(id,new Map(rows.map(row=>[row.clientId,row.value])));}
  return snapshots.get(id);
}
const sessionKey=accountKey('session');
export const localStore={
  // The 1.4 test database is a fresh start. Remove legacy unencrypted caches after secure DB opens.
  clearLegacy:()=>serial(async()=>{await database();const keys=await AsyncStorage.getAllKeys();const legacy=keys.filter(k=>k.startsWith('aedia.'));if(legacy.length)await AsyncStorage.multiRemove(legacy);}),
  loadSession:()=>read(sessionKey,null),saveSession:v=>write(sessionKey,v),clearSession:()=>remove(sessionKey),
  loadProgress:userId=>serial(async()=>{const db=await database(),id=userId||'anonymous',cache=await cacheFor(db,id);return [...cache.values()].map(JSON.parse);}),
  saveProgress:(value,userId)=>serial(async()=>{
    const db=await database(),id=userId||'anonymous',cache=await cacheFor(db,id);
    const updates=value.map(e=>[e.clientId||e.id,JSON.stringify(e)]).filter(([key,json])=>key&&cache.get(key)!==json);
    if(!updates.length)return;
    // All operations use the same keyed connection, serialized; no other operation can join this transaction.
    await db.withTransactionAsync(async()=>{for(const [key,json] of updates)await db.runAsync('INSERT INTO progress(account,clientId,value) VALUES (?,?,?) ON CONFLICT(account,clientId) DO UPDATE SET value=excluded.value',id,key,json);});
    for(const [key,json] of updates)cache.set(key,json);
  }),
  loadSettings:id=>read(accountKey('settings',id),{}),saveSettings:(v,id)=>write(accountKey('settings',id),v),
  loadCursor:id=>read(accountKey('cursor',id),null),saveCursor:(v,id)=>write(accountKey('cursor',id),v),
  clearAccount:id=>serial(async()=>{const db=await database();await db.withTransactionAsync(async()=>{await db.runAsync('DELETE FROM progress WHERE account=?',id);await db.runAsync('DELETE FROM kv WHERE k IN (?,?,?)',accountKey('settings',id),accountKey('cursor',id),sessionKey);});snapshots.delete(id);}),
};
export const createId=()=>Crypto.randomUUID();
