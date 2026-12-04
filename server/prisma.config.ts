import 'dotenv/config';
import { defineConfig } from 'prisma/config';
import { resolveDatabaseUrls } from './db-urls.js';
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: resolveDatabaseUrls().direct },
});
