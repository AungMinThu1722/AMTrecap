import fs from "fs";
import path from "path";
import dotenv from "dotenv";

const PLACEHOLDER_VALUES = new Set([
  "MY_GEMINI_API_KEY",
  "MY_ASSEMBLYAI_API_KEY",
  "MY_ASSEMBLY_API_KEY",
  "YOUR_GEMINI_API_KEY",
  "YOUR_ASSEMBLYAI_API_KEY",
  "YOUR_ASSEMBLY_API_KEY",
]);

function cleanEnvValue(raw: string | undefined): string {
  if (!raw) return "";
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  if (!val || PLACEHOLDER_VALUES.has(val)) {
    return "";
  }
  return val;
}

/**
 * Loads `.env` and `.env.local` from cwd without overwriting real, non-placeholder
 * environment variables already injected by the OS/shell/AI Studio runtime.
 */
export function loadLocalEnvFiles(): void {
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), ".env.local"),
  ];

  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = dotenv.parse(fs.readFileSync(filePath));
      for (const [k, v] of Object.entries(parsed)) {
        const cleaned = cleanEnvValue(v);
        if (!cleaned) continue;
        const existing = cleanEnvValue(process.env[k]);
        if (!existing) {
          process.env[k] = cleaned;
        }
      }
    } catch {
      // Ignore unreadable optional .env file
    }
  }
}

export function getGeminiApiKey(): string {
  loadLocalEnvFiles();
  return cleanEnvValue(process.env.GEMINI_API_KEY);
}

export function isGeminiConfigured(): boolean {
  return Boolean(getGeminiApiKey());
}

export function getAssemblyApiKey(): string {
  loadLocalEnvFiles();
  const candidates = [
    process.env.ASSEMBLYAI_API_KEY,
    process.env.ASSEMBLY_API_KEY,
    process.env.ASSEMBLY_AI_API_KEY,
    process.env.ASSEMBLYAI_KEY,
  ];
  for (const raw of candidates) {
    const cleaned = cleanEnvValue(raw);
    if (cleaned) return cleaned;
  }
  return "";
}

export function isAssemblyConfigured(): boolean {
  return Boolean(getAssemblyApiKey());
}
