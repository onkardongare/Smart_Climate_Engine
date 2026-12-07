import { Request, Response } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { pool } from "../db/pool.js";
import { AppError } from "../middleware/errorHandler.js";
import { env } from "../config/env.js";
import { v4 as uuidv4 } from "uuid";

const uploadsDir = path.resolve(process.cwd(), "uploads");
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    const base = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, "_");
    cb(null, `${base}-${Date.now()}${ext}`);
  },
});

export const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
});

async function analyzeFileWithMlService(
  originalName: string,
  mime: string,
  size: number,
  region: string,
  filePath?: string,
): Promise<string> {
  let contentSnippet = "";
  if (filePath && fs.existsSync(filePath)) {
    try {
      const buffer = fs.readFileSync(filePath);
      contentSnippet = buffer.toString("utf-8", 0, Math.min(buffer.length, 16384));
    } catch {
      // binary or unreadable snippet
    }
  }

  try {
    const mlRes = await fetch(`${env.ML_SERVICE_URL}/internal/documents/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: path.basename(filePath || originalName),
        original_name: originalName,
        mime_type: mime,
        size_bytes: size,
        region,
        content_snippet: contentSnippet,
      }),
      signal: AbortSignal.timeout(4000),
    });

    if (mlRes.ok) {
      const mlData = (await mlRes.json()) as any;
      if (mlData && mlData.summary) {
        return mlData.summary;
      }
    }
  } catch (err: any) {
    console.warn("ML Service Document Analysis Gateway Warning:", err.message);
  }

  return `Document '${originalName}' (${(size / 1024).toFixed(1)} KB) registered for ${region}.`;
}

// POST /api/v1/files/upload
export async function uploadFile(req: Request, res: Response): Promise<void> {
  const file = req.file;
  if (!file) {
    throw new AppError(400, "No file uploaded. Please provide a file in the 'file' form field.");
  }

  const region = (req.body.region as string) || "PCMC Municipal Area";
  const summary = await analyzeFileWithMlService(file.originalname, file.mimetype, file.size, region, file.path);
  const id = uuidv4();

  const result = await pool.query(
    `INSERT INTO environmental.uploaded_files (id, filename, original_name, mime_type, size_bytes, summary, region)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [id, file.filename, file.originalname, file.mimetype, file.size, summary, region],
  );

  res.status(201).json({
    success: true,
    message: `File "${file.originalname}" successfully uploaded and registered.`,
    data: result.rows[0],
  });
}

// GET /api/v1/files
export async function listFiles(req: Request, res: Response): Promise<void> {
  const region = req.query.region as string | undefined;
  const query = region
    ? "SELECT * FROM environmental.uploaded_files WHERE region = $1 OR region = 'All Municipalities' ORDER BY uploaded_at DESC"
    : "SELECT * FROM environmental.uploaded_files ORDER BY uploaded_at DESC";
  const params = region ? [region] : [];
  const result = await pool.query(query, params);

  res.json({
    success: true,
    data: result.rows,
    count: result.rows.length,
  });
}

// DELETE /api/v1/files/:id
export async function deleteFile(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const existing = await pool.query("DELETE FROM environmental.uploaded_files WHERE id = $1 RETURNING filename", [id]);
  if (existing.rowCount === 0) {
    throw new AppError(404, "File record not found");
  }

  const filename = existing.rows[0].filename;
  if (filename) {
    const filePath = path.join(uploadsDir, filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }

  res.json({
    success: true,
    message: "File record deleted successfully.",
  });
}
