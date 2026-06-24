import { query } from "./db.js";
import { extractFileText } from "./extract.js";

// Upsert one row into the full-text search index.
export async function indexDocument({ courseId, sourceType, sourceId, title, body }) {
  try {
    await query(
      `INSERT INTO search_documents (course_id, source_type, source_id, title, body, updated_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (source_type, source_id)
       DO UPDATE SET course_id = EXCLUDED.course_id, title = EXCLUDED.title,
                     body = EXCLUDED.body, updated_at = now()`,
      [courseId, sourceType, sourceId, (title || "").slice(0, 500), (body || "").slice(0, 100_000)]
    );
  } catch (err) {
    console.error("indexDocument failed:", sourceType, sourceId, "-", err.message);
  }
}

export async function removeDocument(sourceType, sourceId) {
  try {
    await query("DELETE FROM search_documents WHERE source_type = $1 AND source_id = $2", [
      sourceType,
      sourceId,
    ]);
  } catch (err) {
    console.error("removeDocument failed:", err.message);
  }
}

// Assignment (or test): body = instructions + (for tests) every question's text.
export async function reindexAssignment(id) {
  const { rows } = await query(
    "SELECT id, course_id, title, instructions, type FROM assignments WHERE id = $1",
    [id]
  );
  const a = rows[0];
  if (!a) return;
  let body = a.instructions || "";
  if (a.type === "test") {
    const { rows: qs } = await query(
      "SELECT prompt, options FROM questions WHERE assignment_id = $1 ORDER BY position, id",
      [id]
    );
    const qtext = qs
      .map((q) => `${q.prompt} ${Array.isArray(q.options) ? q.options.join(" ") : ""}`)
      .join("\n");
    body = `${body}\n${qtext}`.trim();
  }
  await indexDocument({ courseId: a.course_id, sourceType: "assignment", sourceId: a.id, title: a.title, body });
}

export async function reindexAnnouncement(id) {
  const { rows } = await query("SELECT id, course_id, title, body FROM announcements WHERE id = $1", [id]);
  const an = rows[0];
  if (!an) return;
  await indexDocument({
    courseId: an.course_id,
    sourceType: "announcement",
    sourceId: an.id,
    title: an.title,
    body: an.body || "",
  });
}

// File (or class material/link): body = description + extracted file text.
export async function reindexFile(id) {
  const { rows } = await query(
    "SELECT id, course_id, original_name, description, stored_name, link_url FROM files WHERE id = $1",
    [id]
  );
  const f = rows[0];
  if (!f) return;
  let body = f.description || "";
  if (!f.link_url && f.stored_name) {
    const text = await extractFileText({ storedName: f.stored_name, originalName: f.original_name });
    if (text) body = `${body}\n${text}`.trim();
  }
  await indexDocument({
    courseId: f.course_id,
    sourceType: "file",
    sourceId: f.id,
    title: f.original_name,
    body,
  });
}

// One-time (idempotent) indexing of anything not already in the index. Safe to
// run on every boot — it only touches sources with no search_documents row yet.
export async function backfillSearchIndex() {
  try {
    const missing = async (sourceType, table) =>
      (
        await query(
          `SELECT t.id FROM ${table} t
           WHERE NOT EXISTS (SELECT 1 FROM search_documents sd
                             WHERE sd.source_type = $1 AND sd.source_id = t.id)`,
          [sourceType]
        )
      ).rows;

    for (const r of await missing("assignment", "assignments")) await reindexAssignment(r.id);
    for (const r of await missing("announcement", "announcements")) await reindexAnnouncement(r.id);
    for (const r of await missing("file", "files")) await reindexFile(r.id);
    console.log("Search index backfill complete");
  } catch (err) {
    console.error("backfillSearchIndex failed:", err.message);
  }
}
