import { pool, ensureDb } from "./db.js";
import { evaluateRoadCount } from "./rules.js";

const AI_BASE_URL = (process.env.AI_BASE_URL || "http://nginx:8080").replace(/\/$/, "");
const AI_API_KEY = process.env.AI_API_KEY || "mock-dev-key";
const CONCURRENCY = 4;

async function claimNextItem() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const stRes = await client.query(
      "SELECT paused, consecutive_urgent, next_seq FROM dispatcher_state WHERE id = 1 FOR UPDATE"
    );
    const st = stRes.rows[0];
    if (!st || st.paused) {
      await client.query("COMMIT");
      return null;
    }

    const normalWaitingRes = await client.query(
      "SELECT COUNT(*)::int AS c FROM items WHERE status = 'QUEUED' AND urgent = FALSE"
    );
    const hasNormal = normalWaitingRes.rows[0].c > 0;

    let item = null;
    let pickedUrgent = false;

    // G4: 4:1 ratio (at most 4 consecutive urgent items when normal items are waiting)
    if (st.consecutive_urgent >= 4 && hasNormal) {
      const r = await client.query(
        `SELECT * FROM items
         WHERE status = 'QUEUED' AND urgent = FALSE
         ORDER BY created_at ASC, id ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`
      );
      item = r.rows[0] || null;
      pickedUrgent = false;
    } else {
      // Try urgent first
      const ru = await client.query(
        `SELECT * FROM items
         WHERE status = 'QUEUED' AND urgent = TRUE
         ORDER BY created_at ASC, id ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`
      );
      if (ru.rows[0]) {
        item = ru.rows[0];
        pickedUrgent = true;
      } else {
        const rn = await client.query(
          `SELECT * FROM items
           WHERE status = 'QUEUED' AND urgent = FALSE
           ORDER BY created_at ASC, id ASC
           LIMIT 1
           FOR UPDATE SKIP LOCKED`
        );
        item = rn.rows[0] || null;
        pickedUrgent = false;
      }
    }

    if (!item) {
      await client.query("COMMIT");
      return null;
    }

    const assignedSeq = item.seq ?? st.next_seq;
    const nextSeq = item.seq == null ? st.next_seq + 1 : st.next_seq;
    const nextConsecutive = pickedUrgent ? (hasNormal ? st.consecutive_urgent + 1 : 0) : 0;

    await client.query(
      "UPDATE dispatcher_state SET consecutive_urgent = $1, next_seq = $2 WHERE id = 1",
      [nextConsecutive, nextSeq]
    );

    const upd = await client.query(
      `UPDATE items
       SET status = 'PROCESSING', seq = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [assignedSeq, item.id]
    );

    await client.query("COMMIT");
    return upd.rows[0];
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("[dispatcher] claimNextItem error:", err);
    return null;
  } finally {
    client.release();
  }
}

async function processItem(item) {
  let lastError = null;
  let lastUpstream = null;
  let lastReqId = null;

  for (let attempt = 1; attempt <= 3; attempt++) {
    await pool.query("UPDATE items SET attempts = $1, updated_at = NOW() WHERE id = $2", [
      attempt,
      item.id,
    ]);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const resp = await fetch(`${AI_BASE_URL}/v1/detect`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${AI_API_KEY}`,
        },
        body: JSON.stringify({
          item_id: item.id,
          filename: item.item_name,
          attempt,
          image_b64: item.image_data ? Buffer.from(item.image_data).toString("base64") : undefined,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      lastUpstream = resp.headers.get("x-upstream") || lastUpstream;
      lastReqId = resp.headers.get("x-request-id") || lastReqId;

      if (resp.ok) {
        const data = await resp.json();
        const shortSide = Math.min(item.width || 640, item.height || 640);
        const finalStatus = evaluateRoadCount(data.answer, shortSide);

        if (lastUpstream) {
          await pool.query(
            `INSERT INTO upstream_stats (upstream, success_count, last_ok, last_seen)
             VALUES ($1, 1, TRUE, NOW())
             ON CONFLICT (upstream) DO UPDATE
             SET success_count = upstream_stats.success_count + 1,
                 last_ok = TRUE,
                 last_seen = NOW()`,
            [lastUpstream]
          );
        }

        await pool.query(
          `UPDATE items
           SET status = $1, original_status = $1, upstream = $2, request_id = $3,
               raw_json = $4, answer_json = $5, error_text = NULL, updated_at = NOW()
           WHERE id = $6`,
          [
            finalStatus,
            lastUpstream,
            lastReqId,
            JSON.stringify(data.raw || {}),
            JSON.stringify(data.answer || {}),
            item.id,
          ]
        );
        return;
      }

      lastError = `HTTP ${resp.status}`;
      if (lastUpstream) {
        await pool.query(
          `INSERT INTO upstream_stats (upstream, success_count, last_ok, last_seen)
           VALUES ($1, 0, FALSE, NOW())
           ON CONFLICT (upstream) DO UPDATE
           SET last_ok = FALSE, last_seen = NOW()`,
          [lastUpstream]
        );
      }
    } catch (err) {
      clearTimeout(timer);
      lastError = err.name === "AbortError" ? "timeout 60s" : String(err.message || err);
    }
  }

  // Failed all 3 attempts (G5) -> ERROR
  await pool.query(
    `UPDATE items
     SET status = 'ERROR', original_status = 'ERROR', upstream = $1, request_id = $2,
         error_text = $3, updated_at = NOW()
     WHERE id = $4`,
    [lastUpstream, lastReqId, lastError, item.id]
  );
}

export function startDispatcher() {
  if (globalThis.__rcDispatcherStarted) return;
  globalThis.__rcDispatcherStarted = true;

  let active = 0;

  async function tick() {
    try {
      await ensureDb();
      while (active < CONCURRENCY) {
        const item = await claimNextItem();
        if (!item) break;
        active++;
        processItem(item).finally(() => {
          active--;
        });
      }
    } catch (err) {
      console.error("[dispatcher] tick error:", err);
    }
  }

  setInterval(tick, 100);
}
