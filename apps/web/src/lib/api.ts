// ============================================================
// Smart Climate Engine – Gateway API Client
// ============================================================
import type {
  EnvironmentalDataPoint,
  EnvironmentalSummary,
  RegionInfo,
  UploadedFile,
} from "./types";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      ...options,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.error || json.detail || `HTTP ${res.status}`);
    }
    return (json.data ?? json) as T;
  } finally {
    clearTimeout(timeoutId);
  }
}

export const climateApi = {
  getRegions(): Promise<RegionInfo[]> {
    return apiFetch<RegionInfo[]>(`${API_BASE}/api/v1/regions`);
  },

  getFiles(region?: string): Promise<UploadedFile[]> {
    const query = region ? `?region=${encodeURIComponent(region)}` : "";
    return apiFetch<UploadedFile[]>(`${API_BASE}/api/v1/files${query}`);
  },

  async uploadFile(file: File, region: string): Promise<UploadedFile> {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("region", region);

    const res = await fetch(`${API_BASE}/api/v1/files/upload`, {
      method: "POST",
      body: formData,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.error || `Upload failed (${res.status})`);
    }
    return json.data as UploadedFile;
  },

  async deleteFile(id: string): Promise<void> {
    const res = await fetch(`${API_BASE}/api/v1/files/${id}`, { method: "DELETE" });
    if (!res.ok) {
      throw new Error(`Delete failed (${res.status})`);
    }
  },

  sendChatMessage(
    message: string,
    history: Array<{ role: string; content: string }>,
    region?: string,
    budget?: number,
    priorities?: string[],
    active_project?: Record<string, unknown>,
  ) {
    return apiFetch<{
      reply: string;
      metrics?: Record<string, unknown>;
      suggestedFollowups?: string[];
      structured_intent?: Record<string, unknown>;
      region: string;
      budget: number;
      timestamp: string;
    }>(`${API_BASE}/api/v1/chat`, {
      method: "POST",
      body: JSON.stringify({ message, history, region, budget, priorities, active_project }),
    });
  },

  getEnvironmentalData(): Promise<EnvironmentalDataPoint[]> {
    return apiFetch<EnvironmentalDataPoint[]>(`${API_BASE}/api/v1/environmental/data?limit=50`);
  },

  getEnvironmentalSummary(): Promise<EnvironmentalSummary[]> {
    return apiFetch<EnvironmentalSummary[]>(`${API_BASE}/api/v1/environmental/summary`);
  },
};
