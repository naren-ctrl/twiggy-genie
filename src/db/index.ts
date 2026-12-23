/**
 * Database connection.
 *
 * Neon's serverless driver talks to Postgres over HTTP instead of holding a
 * TCP socket open. That matters on Vercel, where each request runs in its own
 * short-lived function: an ordinary Postgres driver would open a connection
 * per request and exhaust the pool almost immediately.
 *
 * WHY THIS IS LAZY
 * My first version read DATABASE_URL at import time and threw if it was
 * missing. That broke `next build`, because the build imports every route to
 * work out what it can pre-render, and the build machine has no database
 * credentials. Connecting on first use instead means the build never needs
 * them, and a missing variable fails at the moment a request actually needs
 * the database, with a message that says what to do about it.
 */

import { neon } from '@neondatabase/serverless';
import { drizzle, type NeonHttpDatabase } from 'drizzle-orm/neon-http';
import * as schema from './schema';

let connection: NeonHttpDatabase<typeof schema> | null = null;

function connect(): NeonHttpDatabase<typeof schema> {
  if (connection) return connection;

  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL is not set. Copy .env.example to .env.local and paste your Neon ' +
        'connection string (the pooled one, with "-pooler" in the host name).',
    );
  }

  connection = drizzle(neon(url), { schema });
  return connection;
}

/**
 * Looks and behaves like a Drizzle database, but does not touch the
 * environment until the first query. Callers just write `db.select()...`.
 */
export const db = new Proxy({} as NeonHttpDatabase<typeof schema>, {
  get(_target, property, receiver) {
    return Reflect.get(connect(), property, receiver);
  },
});

export { schema };
