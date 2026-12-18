import { Pool } from "pg";

const DATABASE_URL = process.env.DATABASE_URL || "postgresql://postgres:postgres@db:5432/hw";

if (!globalThis.__rcPool) {
  globalThis.__rcPool = new Pool({ connectionString: DATABASE_URL, max: 15 });
}
export const pool = globalThis.__rcPool;

let initPromise = null;

export async function ensureDb() {
  if (globalThis.__rcDbReady) return;
  if (!initPromise) {
    initPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          username TEXT PRIMARY KEY,
          password TEXT NOT NULL,
          role TEXT NOT NULL,
          unit TEXT
        );

        CREATE TABLE IF NOT EXISTS items (
          id SERIAL PRIMARY KEY,
          batch_id TEXT NOT NULL,
          item_name TEXT NOT NULL,
          unit TEXT NOT NULL,
          urgent BOOLEAN NOT NULL DEFAULT FALSE,
          status TEXT NOT NULL DEFAULT 'QUEUED',
          original_status TEXT,
          seq INTEGER,
          attempts INTEGER NOT NULL DEFAULT 0,
          upstream TEXT,
          request_id TEXT,
          width INTEGER NOT NULL DEFAULT 0,
          height INTEGER NOT NULL DEFAULT 0,
          image_data BYTEA,
          image_mime TEXT,
          raw_json JSONB,
          answer_json JSONB,
          error_text TEXT,
          submitted_by TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS overrides (
          id SERIAL PRIMARY KEY,
          item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
          old_status TEXT NOT NULL,
          new_status TEXT NOT NULL,
          reason TEXT NOT NULL,
          overridden_by TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS dispatcher_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          paused BOOLEAN NOT NULL DEFAULT FALSE,
          consecutive_urgent INTEGER NOT NULL DEFAULT 0,
          next_seq INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS upstream_stats (
          upstream TEXT PRIMARY KEY,
          success_count INTEGER NOT NULL DEFAULT 0,
          last_ok BOOLEAN NOT NULL DEFAULT TRUE,
          last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await pool.query(`
        ALTER TABLE items ADD COLUMN IF NOT EXISTS image_data BYTEA;
        ALTER TABLE items ADD COLUMN IF NOT EXISTS image_mime TEXT;
      `);

      await pool.query(`
        INSERT INTO dispatcher_state (id, paused, consecutive_urgent, next_seq)
        VALUES (1, FALSE, 0, 1)
        ON CONFLICT (id) DO NOTHING;
      `);

      const testUsers = [
        ["staff1", "Hw-test-pass", "staff", "U1"],
        ["staff2", "Hw-test-pass", "staff", "U2"],
        ["reviewer1", "Hw-test-pass", "reviewer", "ALL"],
        ["admin1", "Hw-test-pass", "admin", null],
      ];
      for (const [u, p, r, unit] of testUsers) {
        await pool.query(
          `INSERT INTO users (username, password, role, unit)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (username) DO NOTHING`,
          [u, p, r, unit]
        );
      }

      globalThis.__rcDbReady = true;
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  await initPromise;
}
