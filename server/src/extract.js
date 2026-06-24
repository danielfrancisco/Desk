import { parseOffice } from "officeparser";
import { readFile } from "node:fs/promises";
import { resolve, join, basename, extname } from "node:path";
import config from "./config.js";

const uploadDir = resolve(config.uploadDir);
const MAX_TEXT = 100_000; // cap stored text so a huge file can't bloat the index

// Formats whose embedded text we can extract directly (no OCR, ~100% accurate).
const OFFICE_EXT = new Set([".pdf", ".docx", ".pptx", ".xlsx", ".odt", ".odp", ".ods"]);
const PLAIN_EXT = new Set([".txt", ".md", ".markdown", ".csv", ".json", ".html", ".htm"]);

// Pulls the readable text out of an uploaded file. Returns "" for images and
// anything we can't parse (those are left for a future OCR phase).
export async function extractFileText({ storedName, originalName }) {
  if (!storedName) return "";
  const ext = extname(originalName || storedName).toLowerCase();
  const path = join(uploadDir, basename(storedName));
  try {
    if (OFFICE_EXT.has(ext)) {
      const text = await parseOffice(path);
      return (text || "").slice(0, MAX_TEXT);
    }
    if (PLAIN_EXT.has(ext)) {
      const text = await readFile(path, "utf8");
      return text.slice(0, MAX_TEXT);
    }
  } catch (err) {
    console.error("extractFileText failed for", originalName, "-", err.message);
  }
  return "";
}
