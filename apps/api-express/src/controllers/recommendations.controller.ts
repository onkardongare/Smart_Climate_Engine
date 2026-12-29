import { Request, Response } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { pool } from "../db/pool.js";
import { AppError } from "../middleware/errorHandler.js";

const DEFAULT_ML_TIMEOUT_MS = 10_000;

export interface DatabaseClient {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

interface RecommendationDependencies {
  db?: DatabaseClient;
  fetchFn?: typeof fetch;
  mlServiceUrl?: string;
  timeoutMs?: number;
}

interface MlRecommendationResponse {
  status?: string;
  scenario_id?: string | null;
  scenario_name?: string | null;
  budget?: number | null;
  headroom?: number | null;
  currency?: string;
  is_mock_data?: boolean;
  data_source?: string;
  unmodeled_interventions?: string[];
  alternatives_evaluated?: number;
  alternatives?: unknown[];
  recommended: Record<string, unknown> | null;
  scores: Record<string, unknown> | null;
  explanation: string;
}

const generateSchema = z.object({
  scenario_id: z.string().uuid(),
  priorities: z.object({
    resilience: z.number().min(0).max(1).default(0.4),
    cost: z.number().min(0).max(1).default(0.3),
    environment: z.number().min(0).max(1).default(0.2),
    feasibility: z.number().min(0).max(1).default(0.1),
  }).optional(),
  budget_constraint: z.number().positive().optional(),
});

function resolveRecommendationStatus(mlData: MlRecommendationResponse): string {
  return mlData.status ?? (mlData.recommended ? "recommended" : "insufficient_data");
}

function buildPersistedRecommended(
  mlData: MlRecommendationResponse,
  scenarioId: string,
  status: string,
): Record<string, unknown> {
  const metadata = {
    status,
    scenario_id: mlData.scenario_id ?? scenarioId,
    scenario_name: mlData.scenario_name ?? null,
    budget: mlData.budget ?? null,
    headroom: mlData.headroom ?? null,
    currency: mlData.currency ?? "INR",
    is_mock_data: mlData.is_mock_data ?? true,
    data_source: mlData.data_source ?? "prototype_mock_estimates",
    unmodeled_interventions: Array.isArray(mlData.unmodeled_interventions)
      ? mlData.unmodeled_interventions
      : [],
    alternatives_evaluated:
      mlData.alternatives_evaluated ??
      (Array.isArray(mlData.alternatives) ? mlData.alternatives.length : 0),
  };

  if (status === "recommended" && mlData.recommended && typeof mlData.recommended === "object") {
    return {
      ...mlData.recommended,
      ...metadata,
    };
  }

  return {
    ...metadata,
    scenario_names: [],
    total_cost: null,
  };
}

function buildPersistedScores(
  mlData: MlRecommendationResponse,
  status: string,
): Record<string, unknown> {
  if (status === "recommended" && mlData.scores && typeof mlData.scores === "object") {
    return mlData.scores;
  }
  return {
    resilience: null,
    cost: null,
    environment: null,
    feasibility: null,
    overall: null,
  };
}

export function createRecommendationHandlers(deps: RecommendationDependencies = {}) {
  const db = deps.db ?? pool;
  const fetchFn = deps.fetchFn ?? fetch;
  const mlServiceUrl = deps.mlServiceUrl ?? env.ML_SERVICE_URL;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_ML_TIMEOUT_MS;

  // POST /api/v1/recommendations/generate
  async function generateRecommendation(req: Request, res: Response): Promise<void> {
    const body = generateSchema.parse(req.body);

    // Check scenario exists
    const scenarioRes = await db.query(
      "SELECT * FROM scenarios.scenarios WHERE id = $1",
      [body.scenario_id],
    );
    if (scenarioRes.rowCount === 0) throw new AppError(404, "Scenario not found");

    // Call ML service for scenario-derived recommendation and explanation
    const mlRes = await fetchFn(`${mlServiceUrl}/optimization/recommend`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenario: scenarioRes.rows[0],
        priorities: body.priorities,
        budget_constraint: body.budget_constraint,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!mlRes.ok) {
      const err = await mlRes.text();
      throw new AppError(502, `ML service error: ${err}`);
    }

    const mlData = (await mlRes.json()) as MlRecommendationResponse;
    if (!mlData || typeof mlData.explanation !== "string") {
      throw new AppError(502, "ML service returned invalid recommendation payload");
    }

    const status = resolveRecommendationStatus(mlData);
    const recommendedPayload = buildPersistedRecommended(mlData, body.scenario_id, status);
    const scoresPayload = buildPersistedScores(mlData, status);

    // Persist actual recommendation result metadata
    const saved = await db.query(
      `INSERT INTO decisions.recommendations (scenario_id, recommended, scores, explanation)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [
        body.scenario_id,
        JSON.stringify(recommendedPayload),
        JSON.stringify(scoresPayload),
        mlData.explanation,
      ],
    );

    res.status(201).json({ success: true, data: saved.rows[0] });
  }

  // GET /api/v1/recommendations/:id
  async function getRecommendation(req: Request, res: Response): Promise<void> {
    const { id } = req.params;
    const result = await db.query(
      "SELECT * FROM decisions.recommendations WHERE id = $1",
      [id],
    );
    if (result.rowCount === 0) throw new AppError(404, "Recommendation not found");
    res.json({ success: true, data: result.rows[0] });
  }

  // GET /api/v1/recommendations  (list by scenario)
  async function listRecommendations(req: Request, res: Response): Promise<void> {
    const { scenario_id } = z.object({ scenario_id: z.string().uuid().optional() }).parse(req.query);

    const result = scenario_id
      ? await db.query(
          "SELECT * FROM decisions.recommendations WHERE scenario_id = $1 ORDER BY created_at DESC",
          [scenario_id],
        )
      : await db.query("SELECT * FROM decisions.recommendations ORDER BY created_at DESC LIMIT 20");

    res.json({ success: true, data: result.rows });
  }

  return {
    generateRecommendation,
    getRecommendation,
    listRecommendations,
  };
}

const defaultHandlers = createRecommendationHandlers();

export const generateRecommendation = defaultHandlers.generateRecommendation;
export const getRecommendation = defaultHandlers.getRecommendation;
export const listRecommendations = defaultHandlers.listRecommendations;
