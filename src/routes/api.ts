import { Router } from "express";
import { pool } from "../db";
import { redis } from "../cache";
import { config } from "../config";

const router = Router();

// Used by the frontend "cache demo": same lookup as a redirect, but returns JSON with HIT/MISS and timing.
router.get("/resolve/:code", async (req, res) => {
  const { code } = req.params;
  if (!/^[0-9a-zA-Z]{1,12}$/.test(code)) return res.status(404).json({ error: "Not found" });

  const t0 = process.hrtime.bigint();
  let cache: "HIT" | "MISS" | "OFF" = config.cacheEnabled ? "MISS" : "OFF";
  let longUrl: string | null = null;
  try {
    if (config.cacheEnabled) {
      longUrl = await redis.get(`url:${code}`).catch(() => null);
      if (longUrl) cache = "HIT";
    }
    if (!longUrl) {
      const r = await pool.query("SELECT long_url FROM urls WHERE code = $1", [code]);
      if (r.rowCount === 0) return res.status(404).json({ error: "Not found" });
      longUrl = r.rows[0].long_url as string;
      if (config.cacheEnabled) {
        redis.set(`url:${code}`, longUrl, "EX", config.cacheTtlSeconds).catch(() => {});
      }
    }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    return res.json({ longUrl, cache, ms: Math.round(ms * 100) / 100 });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "Internal error" });
  }
});

export default router;
