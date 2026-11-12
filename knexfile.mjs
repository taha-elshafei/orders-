// knexfile for the raw knex CLI (`npx knex`), kept at repository root.
// The project's own runner is `npm run migrate` (src/lib/db/migrate.ts).
import 'dotenv/config';

const ssl = process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined;

const connection = {
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 5432),
  user: process.env.DB_USER ?? 'postgres',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_NAME ?? 'orders',
  ssl,
};

export default {
  development: { client: 'pg', connection, migrations: { directory: 'migrations' } },
  test: {
    client: 'pg',
    connection: { ...connection, database: process.env.DB_TEST_NAME ?? 'orders_test' },
    migrations: { directory: 'migrations' },
  },
  production: { client: 'pg', connection, migrations: { directory: 'migrations' } },
};
