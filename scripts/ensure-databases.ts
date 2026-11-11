// One-off: ensure dev/test databases exist (run with tsx from repo root).
import 'dotenv/config';
import pg from 'pg';

const client = new pg.Client({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: 'postgres',
});

try {
  await client.connect();
  console.log('CONNECTED OK');
  for (const name of ['orders', 'orders_test']) {
    const exists = await client.query('select 1 from pg_database where datname = $1', [name]);
    if (exists.rowCount === 0) {
      await client.query(`CREATE DATABASE "${name}"`);
      console.log(`created db: ${name}`);
    } else {
      console.log(`exists db: ${name}`);
    }
  }
} catch (error) {
  console.log('FAILED:', (error as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
