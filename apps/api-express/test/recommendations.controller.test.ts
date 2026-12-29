import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Request, Response } from "express";
import { ZodError } from "zod";
import {
  createRecommendationHandlers,
  type DatabaseClient,
} from "../src/controllers/recommendations.controller.js";

const SCENARIO_ID = "a0000000-0000-0000-0000-000000000003";
const SCENARIO_ROW = {
  id: SCENARIO_ID,
  name: "Option C: Permeable Pavements & Bioswales Integration",
  budget: "150000000.00",
  interventions: ["permeable_pavement", "bioswales", "rainwater_harvesting"],
};

function fakeRes() {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

function fakeDb(scenarioRow: Record<string, unknown> | null = SCENARIO_ROW) {
  const inserts: unknown[][] = [];
  const db = {
    inserts,
    async query(sql: string, params?: unknown[]) {
      if (sql.startsWith("SELECT * FROM scenarios.scenarios")) {
        return scenarioRow
          ? { rows: [scenarioRow], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      if (sql.startsWith("INSERT INTO decisions.recommendations")) {
        inserts.push(params ?? []);
        return {
          rows: [
            {
              id: "b0000000-0000-0000-0000-000000000001",
              scenario_id: params?.[0],
              recommended: JSON.parse(String(params?.[1])),
              scores: JSON.parse(String(params?.[2])),
              explanation: params?.[3],
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  return db satisfies DatabaseClient & { inserts: unknown[][] };
}

describe("generateRecommendation", () => {
  test("persists actual recommendation metadata, budget, and headroom from ML service", async () => {
    const db = fakeDb();
    let capturedBody: Record<string, unknown> | undefined;
    let capturedSignal: AbortSignal | null | undefined;

    const mlResponse = {
      status: "recommended",
      scenario_id: SCENARIO_ID,
      scenario_name: SCENARIO_ROW.name,
      budget: 150000000,
      headroom: 65000000,
      currency: "INR",
      is_mock_data: true,
      data_source: "prototype_mock_estimates",
      unmodeled_interventions: [],
      alternatives_evaluated: 7,
      recommended: {
        combination_id: "combo-a0000000-bioswales-rainwater-harvesting",
        scenario_ids: ["bioswales", "rainwater_harvesting"],
        scenario_names: ["Bioswales & Rain Gardens", "Community Rainwater Harvesting"],
        total_cost: 85000000,
      },
      scores: {
        resilience: 0.42,
        cost: 0.4333,
        environment: 0.89,
        feasibility: 0.7778,
        overall: 0.5538,
      },
      explanation: "Selected combo-a0000000-bioswales-rainwater-harvesting within INR 150,000,000; headroom INR 65,000,000.",
    };

    const { generateRecommendation } = createRecommendationHandlers({
      db,
      mlServiceUrl: "http://ml.local",
      fetchFn: async (_url, init) => {
        capturedBody = JSON.parse(String(init?.body));
        capturedSignal = init?.signal;
        return new globalThis.Response(JSON.stringify(mlResponse), { status: 200 });
      },
    });

    const req = {
      body: {
        scenario_id: SCENARIO_ID,
        budget_constraint: 150000000,
        priorities: { resilience: 0.5, cost: 0.3, environment: 0.1, feasibility: 0.1 },
      },
    } as Request;
    const res = fakeRes();

    await generateRecommendation(req, res as unknown as Response);

    assert.equal(res.statusCode, 201);
    assert.ok(capturedSignal instanceof AbortSignal);
    assert.deepEqual(capturedBody?.scenario, SCENARIO_ROW);
    assert.equal(capturedBody?.budget_constraint, 150000000);
    assert.equal(db.inserts.length, 1);

    const persistedRecommended = JSON.parse(String(db.inserts[0][1]));
    const persistedScores = JSON.parse(String(db.inserts[0][2]));
    assert.equal(persistedRecommended.status, "recommended");
    assert.equal(persistedRecommended.combination_id, "combo-a0000000-bioswales-rainwater-harvesting");
    assert.equal(persistedRecommended.budget, 150000000);
    assert.equal(persistedRecommended.headroom, 65000000);
    assert.equal(persistedRecommended.total_cost, 85000000);
    assert.equal(persistedRecommended.is_mock_data, true);
    assert.equal(persistedRecommended.data_source, "prototype_mock_estimates");
    assert.equal(persistedRecommended.alternatives_evaluated, 7);
    assert.deepEqual(persistedScores, mlResponse.scores);
  });

  test("persists non-null metadata without fake scores for no_feasible_option", async () => {
    const db = fakeDb();
    const mlResponse = {
      status: "no_feasible_option",
      scenario_id: SCENARIO_ID,
      scenario_name: SCENARIO_ROW.name,
      budget: 10000000,
      headroom: null,
      currency: "INR",
      is_mock_data: true,
      data_source: "prototype_mock_estimates",
      unmodeled_interventions: ["custom_item"],
      alternatives_evaluated: 7,
      recommended: null,
      scores: null,
      explanation: "No feasible portfolio found within INR 10,000,000. Prototype mock estimates only.",
    };

    const { generateRecommendation } = createRecommendationHandlers({
      db,
      mlServiceUrl: "http://ml.local",
      fetchFn: async () => new globalThis.Response(JSON.stringify(mlResponse), { status: 200 }),
    });

    const req = {
      body: { scenario_id: SCENARIO_ID, budget_constraint: 10000000 },
    } as Request;
    const res = fakeRes();

    await generateRecommendation(req, res as unknown as Response);

    assert.equal(res.statusCode, 201);
    const persistedRecommended = JSON.parse(String(db.inserts[0][1]));
    const persistedScores = JSON.parse(String(db.inserts[0][2]));

    assert.equal(persistedRecommended.status, "no_feasible_option");
    assert.equal(persistedRecommended.budget, 10000000);
    assert.equal(persistedRecommended.headroom, null);
    assert.equal(persistedRecommended.total_cost, null);
    assert.deepEqual(persistedRecommended.scenario_names, []);
    assert.deepEqual(persistedRecommended.unmodeled_interventions, ["custom_item"]);
    assert.equal(persistedRecommended.alternatives_evaluated, 7);
    assert.deepEqual(persistedScores, {
      resilience: null,
      cost: null,
      environment: null,
      feasibility: null,
      overall: null,
    });
  });

  test("preserves scores when ML response omits status but includes recommended and scores", async () => {
    const db = fakeDb();
    const mlResponse = {
      recommended: {
        combination_id: "combo-legacy",
        scenario_names: ["Bioswales & Rain Gardens"],
        total_cost: 55000000,
      },
      scores: {
        resilience: 0.4,
        cost: 0.6333,
        environment: 0.9,
        feasibility: 0.7778,
        overall: 0.6078,
      },
      explanation: "Selected combo-legacy within INR 150,000,000.",
    };

    const { generateRecommendation } = createRecommendationHandlers({
      db,
      mlServiceUrl: "http://ml.local",
      fetchFn: async () => new globalThis.Response(JSON.stringify(mlResponse), { status: 200 }),
    });

    const req = {
      body: { scenario_id: SCENARIO_ID },
    } as Request;
    const res = fakeRes();

    await generateRecommendation(req, res as unknown as Response);

    assert.equal(res.statusCode, 201);
    const persistedRecommended = JSON.parse(String(db.inserts[0][1]));
    const persistedScores = JSON.parse(String(db.inserts[0][2]));
    assert.equal(persistedRecommended.status, "recommended");
    assert.deepEqual(persistedScores, mlResponse.scores);
  });

  test("rejects non-positive budget_constraint before querying DB or ML service", async () => {
    let fetchCalled = false;
    const db = fakeDb();
    const { generateRecommendation } = createRecommendationHandlers({
      db,
      fetchFn: async () => {
        fetchCalled = true;
        throw new Error("should not be called");
      },
    });

    const req = {
      body: { scenario_id: SCENARIO_ID, budget_constraint: 0 },
    } as Request;

    await assert.rejects(
      generateRecommendation(req, fakeRes() as unknown as Response),
      (err) => err instanceof ZodError,
    );
    assert.equal(fetchCalled, false);
    assert.equal(db.inserts.length, 0);
  });
});
