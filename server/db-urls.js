function parsePostgres(value, name) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch { throw new Error(`${name}: URL PostgreSQL inválida.`); }
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || !url.hostname || !url.username || !url.pathname.slice(1) || String(value).includes('COLE_AQUI')) {
    throw new Error(`${name}: URL PostgreSQL inválida.`);
  }
  return url;
}

export function resolveDatabaseUrls(env = process.env) {
  const app = parsePostgres(env.DATABASE_URL, 'DATABASE_URL');
  const direct = new URL(app.toString());
  const neon = /\.neon\.tech$/i.test(app.hostname);
  if (neon) {
    direct.hostname = direct.hostname.replace(/-pooler(?=\.)/i, '');
    direct.searchParams.delete('pgbouncer');
    return { application: app.toString(), direct: direct.toString(), derived: true };
  }
  return { application: app.toString(), direct: env.DIRECT_URL?.trim() ? parsePostgres(env.DIRECT_URL, 'DIRECT_URL').toString() : direct.toString(), derived: false };
}
