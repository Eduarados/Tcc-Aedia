import 'dotenv/config';
import pg from 'pg';
import { resolveDatabaseUrls } from './db-urls.js';
let urls;
try { urls = resolveDatabaseUrls(); }
catch (error) { console.error(error.message); process.exit(1); }
if (urls.derived) console.log('Neon: conexão direta derivada de DATABASE_URL (mesmo banco e credenciais).');
let failed = false;
for (const [name, connectionString] of [['Aplicativo', urls.application], ['Direta', urls.direct]]) {
  let client;
  try {
    const url = new URL(connectionString);
    client = new pg.Client({ connectionString, connectionTimeoutMillis: 20000, enableChannelBinding: true });
    await client.connect();
    await client.query('SELECT 1');
    console.log(`${name}: conexão OK (${url.hostname})`);
  } catch (error) {
    failed = true;
    const message = String(error.message).replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[URL omitida]');
    console.error(`${name}: ${error.code || error.name} - ${message}`);
  } finally { if (client) await client.end().catch(() => {}); }
}
if (failed) process.exitCode = 1;
