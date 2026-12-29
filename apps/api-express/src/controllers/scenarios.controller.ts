import { Request, Response } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { pool } from "../db/pool.js";
import { redis } from "../config/redis.js";
import { logger } from "../config/logger.js";
import { AppError } from "../middleware/errorHandler.js";
import {
  deleteCached,
  getCached,
  parseCachedJson,
  setCached,
  type CacheClient,
  type CacheDeleter,
  type CacheLogger,
} from "../lib/safe-cache.js";

export interface DatabaseClient {
  query(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

export interface ScenarioCacheClient extends CacheClient, CacheDeleter {}

export interface ScenarioDeps {
  cache: ScenarioCacheClient;
  db: DatabaseClient;
  logger: CacheLogger;
  cacheTimeoutMs?: number;
}

const createScenarioSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().optional(),
  region: z.object({
    type: z.literal("Polygon"),
    coordinates: z.array(z.array(z.tuple([z.number(), z.number()]))),
  }),
  budget: z.number().positive(),
  interventions: z.array(z.string()).min(1),
});

// Redis is optional. If cache invalidation fails after a successful write,
// scenarios:list may serve stale data for up to CACHE_TTL (60 seconds).
const CACHE_TTL = 60;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function createScenarioHandlers(deps: ScenarioDeps) {
  // GET /api/v1/scenarios
  async function listScenarios(_req: Request, res: Response): Promise<void> {
    const cacheKey = "scenarios:list";
    const cached = await getCached(
      deps.cache,
      cacheKey,
      deps.logger,
      deps.cacheTimeoutMs,
    );

    if (cached) {
      const data = parseCachedJson(cached, cacheKey, deps.logger, Array.isArray);
      if (data !== null) {
        res.json({ success: true, data, source: "cache" });
        return;
      }
    }

    const result = await deps.db.query(
      "SELECT id, name, description, budget, interventions, created_at FROM scenarios.scenarios ORDER BY created_at DESC LIMIT 50",
    );

    await setCached(
      deps.cache,
      cacheKey,
      CACHE_TTL,
      JSON.stringify(result.rows),
      deps.logger,
      deps.cacheTimeoutMs,
    );
    res.json({ success: true, data: result.rows });
  }

  // GET /api/v1/scenarios/:id
  async function getScenario(req: Request, res: Response): Promise<void> {
    const { id } = req.params;
    const cacheKey = `scenarios:${id}`;
    const cached = await getCached(
      deps.cache,
      cacheKey,
      deps.logger,
      deps.cacheTimeoutMs,
    );

    if (cached) {
      const data = parseCachedJson(cached, cacheKey, deps.logger, isRecord);
      if (data !== null) {
        res.json({ success: true, data, source: "cache" });
        return;
      }
    }

    const result = await deps.db.query(
      "SELECT * FROM scenarios.scenarios WHERE id = $1",
      [id],
    );

    if (result.rowCount === 0) throw new AppError(404, "Scenario not found");

    await setCached(
      deps.cache,
      cacheKey,
      CACHE_TTL,
      JSON.stringify(result.rows[0]),
      deps.logger,
      deps.cacheTimeoutMs,
    );
    res.json({ success: true, data: result.rows[0] });
  }

  // POST /api/v1/scenarios
  async function createScenario(req: Request, res: Response): Promise<void> {
    const body = createScenarioSchema.parse(req.body);

    const result = await deps.db.query(
      `INSERT INTO scenarios.scenarios (name, description, budget, interventions)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [body.name, body.description ?? null, body.budget, JSON.stringify(body.interventions)],
    );

    // Best-effort invalidation: DB insert already succeeded; stale list expires within CACHE_TTL.
    await deleteCached(
      deps.cache,
      "scenarios:list",
      deps.logger,
      deps.cacheTimeoutMs,
    );
    res.status(201).json({ success: true, data: result.rows[0] });
  }

  // POST /api/v1/scenarios/:id/simulate
  async function simulateScenario(req: Request, res: Response): Promise<void> {
    const { id } = req.params;
    const scenario = await deps.db.query(
      "SELECT * FROM scenarios.scenarios WHERE id = $1",
      [id],
    );
    if (scenario.rowCount === 0) throw new AppError(404, "Scenario not found");

    const mlRes = await fetch(`${env.ML_SERVICE_URL}/scenario-engine/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scenario_id: id, ...scenario.rows[0] }),
      signal: AbortSignal.timeout(10000),
    });

    if (!mlRes.ok) {
      throw new AppError(502, "ML service simulation failed");
    }

    const mlData = await mlRes.json();
    res.json({ success: true, data: mlData });
  }

  return {
    listScenarios,
    getScenario,
    createScenario,
    simulateScenario,
  };
}

export const {
  listScenarios,
  getScenario,
  createScenario,
  simulateScenario,
} = createScenarioHandlers({ cache: redis, db: pool, logger });

// POST /api/v1/scenarios/simulate
export async function simulateCustomScenario(req: Request, res: Response): Promise<void> {
  const {
    name = "Custom Intervention Scenario",
    region = "PCMC Municipal Area",
    budget = 350000000,
    interventions = ["wetland_restoration", "permeable_pavement"],
  } = req.body;

  let mlRes: globalThis.Response;
  try {
    mlRes = await fetch(`${env.ML_SERVICE_URL}/scenario-engine/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, region, budget, interventions }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (err: any) {
    throw new AppError(502, `ML Scenario Engine unavailable: ${err.message}`);
  }

  if (!mlRes.ok) {
    throw new AppError(mlRes.status, await mlRes.text());
  }

  const mlData = await mlRes.json();
  res.json({ success: true, data: mlData });
}
