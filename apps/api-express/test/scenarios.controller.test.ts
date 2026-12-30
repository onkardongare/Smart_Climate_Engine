import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Request, Response } from "express";
import {
  createScenarioHandlers,
  type DatabaseClient,
  type ScenarioCacheClient,
} from "../src/controllers/scenarios.controller.js";

const scenarioRow = {
  id: "a0000000-0000-0000-0000-000000000003",
  name: "Option C: Permeable Pavements & Bioswales",
  description: "Source control",
  budget: "150000000.00",
  interventions: ["permeable_pavement", "bioswales"],
};

const createBody = {
  name: scenarioRow.name,
  description: scenarioRow.description,
  region: {
    type: "Polygon" as const,
    coordinates: [[[73.7, 18.5], [73.8, 18.5], [73.8, 18.6], [73.7, 18.5]]],
  },
  budget: 150000000,
  interventions: ["permeable_pavement", "bioswales"],
};

function fakeDb() {
  const db = {
    calls: 0,
    async query(_sql: string, _params?: unknown[]) {
      db.calls += 1;
      return { rows: [scenarioRow], rowCount: 1 };
    },
  };
  return db satisfies DatabaseClient & { calls: number };
}

function fakeLogger() {
  const warnings: string[] = [];
  return {
    warnings,
    warn(_obj: object, msg: string) {
      warnings.push(msg);
    },
  };
}

function fakeRes() {
  const res = {
    statusCode: 200,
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

const failingCache: ScenarioCacheClient = {
  async get() {
    throw new Error("Redis unavailable");
  },
  async setex() {
    throw new Error("Redis unavailable");
  },
  async del() {
    throw new Error("Redis unavailable");
  },
};

const hangingCache: ScenarioCacheClient = {
  get: () => new Promise<string | null>(() => {}),
  setex: () => new Promise<unknown>(() => {}),
  del: () => new Promise<unknown>(() => {}),
};

function handlersWith(cache: ScenarioCacheClient, db = fakeDb(), logger = fakeLogger()) {
  const handlers = createScenarioHandlers({
    cache,
    db,
    logger,
    cacheTimeoutMs: 20,
  });
  return { ...handlers, db, logger };
}

const listReq = {} as Request;
const getReq = { params: { id: scenarioRow.id } } as unknown as Request;
const createReq = { body: createBody } as Request;

describe("scenario handlers when Redis is unavailable or hanging", () => {
  test("listScenarios falls back to database when cache get/set reject", async () => {
    const { listScenarios, db, logger } = handlersWith(failingCache);
    const res = fakeRes();

    await listScenarios(listReq, res as unknown as Response);

    assert.deepEqual(res.body, { success: true, data: [scenarioRow] });
    assert.equal(db.calls, 1);
    assert.equal(logger.warnings.length, 2);
  });

  test("getScenario falls back to database when cache get/set reject", async () => {
    const { getScenario, db, logger } = handlersWith(failingCache);
    const res = fakeRes();

    await getScenario(getReq, res as unknown as Response);

    assert.deepEqual(res.body, { success: true, data: scenarioRow });
    assert.equal(db.calls, 1);
    assert.equal(logger.warnings.length, 2);
  });

  test("listScenarios and getScenario stay bounded when Redis hangs", async () => {
    const { listScenarios, getScenario, db } = handlersWith(hangingCache);
    const started = Date.now();

    const listRes = fakeRes();
    await listScenarios(listReq, listRes as unknown as Response);
    assert.deepEqual(listRes.body, { success: true, data: [scenarioRow] });

    const getRes = fakeRes();
    await getScenario(getReq, getRes as unknown as Response);
    assert.deepEqual(getRes.body, { success: true, data: scenarioRow });

    assert.equal(db.calls, 2);
    assert.ok(Date.now() - started < 1000, "responses should be bounded by cache timeout");
  });

  test("createScenario returns 201 when cache invalidation rejects", async () => {
    const { createScenario, db, logger } = handlersWith(failingCache);
    const res = fakeRes();

    await createScenario(createReq, res as unknown as Response);

    assert.equal(res.statusCode, 201);
    assert.deepEqual(res.body, { success: true, data: scenarioRow });
    assert.equal(db.calls, 1);
    assert.equal(logger.warnings.length, 1);
    assert.match(logger.warnings[0], /stale/i);
  });

  test("createScenario returns 201 promptly when cache invalidation hangs", async () => {
    const { createScenario, db, logger } = handlersWith(hangingCache);
    const res = fakeRes();
    const started = Date.now();

    await createScenario(createReq, res as unknown as Response);

    assert.equal(res.statusCode, 201);
    assert.deepEqual(res.body, { success: true, data: scenarioRow });
    assert.equal(db.calls, 1);
    assert.equal(logger.warnings.length, 1);
    assert.ok(Date.now() - started < 1000, "createScenario should be bounded by cache timeout");
  });
});

describe("scenario handlers with malformed cache entries", () => {
  for (const [label, payload] of [
    ["invalid JSON", "{not-json"],
    ["wrong shape for list", JSON.stringify({ not: "an array" })],
  ] as const) {
    test(`listScenarios falls back to database on ${label}`, async () => {
      const cache: ScenarioCacheClient = {
        async get() {
          return payload;
        },
        async setex() {
          return "OK";
        },
        async del() {
          return 1;
        },
      };
      const { listScenarios, db, logger } = handlersWith(cache);
      const res = fakeRes();

      await listScenarios(listReq, res as unknown as Response);

      assert.deepEqual(res.body, { success: true, data: [scenarioRow] });
      assert.equal(db.calls, 1);
      assert.equal(logger.warnings.length, 1);
    });
  }

  for (const [label, payload] of [
    ["invalid JSON", "corrupt"],
    ["wrong shape for item (array)", JSON.stringify([scenarioRow])],
    ["wrong shape for item (null)", "null"],
  ] as const) {
    test(`getScenario falls back to database on ${label}`, async () => {
      const cache: ScenarioCacheClient = {
        async get() {
          return payload;
        },
        async setex() {
          return "OK";
        },
        async del() {
          return 1;
        },
      };
      const { getScenario, db, logger } = handlersWith(cache);
      const res = fakeRes();

      await getScenario(getReq, res as unknown as Response);

      assert.deepEqual(res.body, { success: true, data: scenarioRow });
      assert.equal(db.calls, 1);
      assert.equal(logger.warnings.length, 1);
    });
  }
});

describe("scenario handlers when Redis is healthy", () => {
  test("preserves cache hits and 60s TTL on reads and invalidates list on create", async () => {
    const store = new Map<string, { ttl: number; value: string }>();
    const deleted: string[] = [];
    const cache: ScenarioCacheClient = {
      async get(key) {
        return store.get(key)?.value ?? null;
      },
      async setex(key, ttl, value) {
        store.set(key, { ttl, value });
        return "OK";
      },
      async del(key) {
        deleted.push(key);
        store.delete(key);
        return 1;
      },
    };
    const { listScenarios, getScenario, createScenario, db } = handlersWith(cache);

    // Cold reads populate cache with 60s TTL.
    await listScenarios(listReq, fakeRes() as unknown as Response);
    await getScenario(getReq, fakeRes() as unknown as Response);
    assert.equal(store.get("scenarios:list")?.ttl, 60);
    assert.equal(store.get(`scenarios:${scenarioRow.id}`)?.ttl, 60);
    assert.equal(db.calls, 2);

    // Warm reads serve from cache without querying DB.
    const listHit = fakeRes();
    await listScenarios(listReq, listHit as unknown as Response);
    assert.deepEqual(listHit.body, { success: true, data: [scenarioRow], source: "cache" });

    const getHit = fakeRes();
    await getScenario(getReq, getHit as unknown as Response);
    assert.deepEqual(getHit.body, { success: true, data: scenarioRow, source: "cache" });
    assert.equal(db.calls, 2);

    // Successful create invalidates scenarios:list and returns 201.
    const createRes = fakeRes();
    await createScenario(createReq, createRes as unknown as Response);
    assert.equal(createRes.statusCode, 201);
    assert.deepEqual(deleted, ["scenarios:list"]);
    assert.equal(store.has("scenarios:list"), false);
  });
});
