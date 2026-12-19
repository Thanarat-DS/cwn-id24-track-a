import { pool } from "./db.js";

/**
 * X-Upstream lists every address NGINX tried, in order: "127.0.0.1:8201, 127.0.0.1:8101".
 * Only the last one can have answered, the ones before it failed. A name without a port is the
 * NGINX group ("no live upstreams"), not an address.
 */
export function triedUpstreams(header) {
  return [...new Set(String(header || "").split(/\s*,\s*|\s+:\s+/).filter((a) => /:\d+$/.test(a)))];
}

/** One row per address: `ok` says whether the request ended with an answer from the last address. */
export async function recordUpstreams(header, ok) {
  const tried = triedUpstreams(header);
  for (const [i, upstream] of tried.entries()) {
    const answered = ok && i === tried.length - 1;
    await pool.query(
      `INSERT INTO upstream_stats (upstream, success_count, last_ok, last_seen)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (upstream) DO UPDATE
       SET success_count = upstream_stats.success_count + $2, last_ok = $3, last_seen = NOW()`,
      [upstream, answered ? 1 : 0, answered]
    );
  }
}
