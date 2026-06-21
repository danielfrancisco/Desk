import { useEffect, useState, useCallback } from "react";
import { Link, useParams } from "react-router-dom";
import { api, downloadFile } from "../api.js";
import { useSettings } from "../settings.jsx";
import { fmtDate } from "../i18n.js";
import styles from "./Assignment.module.css";

// Files attached to the assignment (the homework/test material), with an optional
// remove control for the teacher.
function AttachedFiles({ files, onDetach }) {
  const { t } = useSettings();
  if (!files?.length) return null;
  return (
    <div className={styles.attachments}>
      <p className={styles.meta}>{t("attached_files")}</p>
      <ul className={styles.fileList}>
        {files.map((f) => (
          <li key={f.id} className={styles.fileRow}>
            <button className={styles.fileLink} onClick={() => downloadFile(f.id, f.original_name)}>
              {f.original_name}
            </button>
            {onDetach && (
              <button className={styles.linkBtn} type="button" onClick={() => onDetach(f.id)}>
                {t("remove")}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// Teacher uploads a material file (Word/PPT/Excel/PDF…) and attaches it in one step.
function TeacherAttach({ assignment, onChanged }) {
  const { t } = useSettings();
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const attach = async (e) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("description", `${t("material_for")} ${assignment.title}`);
      const up = await api.upload(`/courses/${assignment.course_id}/files`, fd);
      await api.post(`/assignments/${assignment.id}/files`, { file_id: up.file.id });
      setFile(null);
      e.target.reset?.();
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className={styles.formRow} onSubmit={attach}>
      <input type="file" onChange={(e) => setFile(e.target.files[0] || null)} />
      <button className={styles.primaryBtn} disabled={!file || busy}>
        {busy ? t("uploading") : t("attach_file")}
      </button>
      {error && <p className={styles.error}>{error}</p>}
    </form>
  );
}

function SubmitBox({ assignment, submission, onSubmitted }) {
  const { t, lang } = useSettings();
  const [content, setContent] = useState(submission?.content || "");
  const [linkUrl, setLinkUrl] = useState(submission?.link_url || "");
  const [file, setFile] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const graded = submission?.graded_at != null;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      // Upload the completed file to the course first (if one was chosen), then
      // submit referencing its id. Reuses any previously submitted file otherwise.
      let fileId = submission?.file_id || null;
      if (file) {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("description", `${t("submission_for")} ${assignment.title}`);
        const up = await api.upload(`/courses/${assignment.course_id}/files`, fd);
        fileId = up.file.id;
      }
      await api.post(`/assignments/${assignment.id}/submissions`, {
        content,
        file_id: fileId,
        link_url: linkUrl,
      });
      onSubmitted();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (graded) {
    return (
      <div className={styles.gradeCard}>
        <h3>
          {t("grade")}: {submission.grade} / {assignment.points}
        </h3>
        {submission.feedback && <p className={styles.feedback}>“{submission.feedback}”</p>}
        <p className={styles.meta}>{t("your_submission_label")}</p>
        {submission.content && <p className={styles.submissionText}>{submission.content}</p>}
        {submission.file_id && (
          <button className={styles.fileLink} onClick={() => downloadFile(submission.file_id, submission.file_name)}>
            {submission.file_name || t("download_file")}
          </button>
        )}
        {submission.link_url && (
          <a href={submission.link_url} target="_blank" rel="noreferrer">{submission.link_url}</a>
        )}
      </div>
    );
  }

  return (
    <form className={styles.submitForm} onSubmit={submit}>
      <h3>{submission ? t("update_submission") : t("your_submission")}</h3>
      {submission && (
        <p className={styles.meta}>
          {t("submitted_note", { date: fmtDate(submission.submitted_at, lang) })}
        </p>
      )}
      <textarea
        rows={6}
        placeholder={t("answer_ph")}
        value={content}
        onChange={(e) => setContent(e.target.value)}
      />
      <label className={styles.meta}>{t("attach_completed_file")}</label>
      <input type="file" onChange={(e) => setFile(e.target.files[0] || null)} />
      {submission?.file_id && !file && (
        <p className={styles.meta}>{t("current_file")}: {submission.file_name}</p>
      )}
      <input
        placeholder={t("submission_link_ph")}
        value={linkUrl}
        onChange={(e) => setLinkUrl(e.target.value)}
      />
      {error && <p className={styles.error}>{error}</p>}
      <button className={styles.primaryBtn} disabled={busy}>
        {busy ? t("submitting") : submission ? t("resubmit") : t("submit")}
      </button>
    </form>
  );
}

function GradingTable({ assignment }) {
  const { t, lang } = useSettings();
  const [subs, setSubs] = useState(null);
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState({});

  const load = useCallback(
    () => api.get(`/assignments/${assignment.id}/submissions`).then((d) => setSubs(d.submissions)),
    [assignment.id]
  );
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const grade = async (sub) => {
    const draft = drafts[sub.id] || {};
    try {
      await api.patch(`/submissions/${sub.id}/grade`, {
        grade: Number(draft.grade ?? sub.grade),
        feedback: draft.feedback ?? sub.feedback ?? "",
      });
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const setDraft = (id, patch) =>
    setDrafts((d) => ({ ...d, [id]: { ...d[id], ...patch } }));

  if (error) return <p className={styles.error}>{error}</p>;
  if (!subs) return <p>{t("loading_submissions")}</p>;
  if (subs.length === 0) return <p className={styles.meta}>{t("no_submissions")}</p>;

  return (
    <div>
      <h3>{t("submissions")} ({subs.length})</h3>
      {subs.map((s) => (
        <div key={s.id} className={styles.subCard}>
          <div className={styles.subHead}>
            <strong>{s.student_name}</strong>
            <span className={styles.meta}>{fmtDate(s.submitted_at, lang)}</span>
            {s.graded_at && <span className={styles.gradedBadge}>{t("graded")}: {s.grade}</span>}
          </div>
          {s.content && <p className={styles.submissionText}>{s.content}</p>}
          {s.file_id && (
            <button className={styles.fileLink} onClick={() => downloadFile(s.file_id, s.file_name)}>
              {s.file_name || t("download_file")}
            </button>
          )}
          {s.link_url && (
            <a href={s.link_url} target="_blank" rel="noreferrer">{s.link_url}</a>
          )}
          <div className={styles.gradeRow}>
            <input
              type="number"
              min="0"
              max={assignment.points}
              placeholder={`${t("grade")} / ${assignment.points}`}
              defaultValue={s.grade ?? ""}
              onChange={(e) => setDraft(s.id, { grade: e.target.value })}
            />
            <input
              placeholder={t("feedback_ph")}
              defaultValue={s.feedback ?? ""}
              onChange={(e) => setDraft(s.id, { feedback: e.target.value })}
            />
            <button className={styles.primaryBtn} onClick={() => grade(s)} type="button">
              {t("save_grade")}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function Assignment() {
  const { assignmentId } = useParams();
  const { t, lang } = useSettings();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(
    () => api.get(`/assignments/${assignmentId}`).then(setData),
    [assignmentId]
  );
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  if (error) return <p className={styles.error}>{error}</p>;
  if (!data) return <p>{t("loading")}</p>;

  const { assignment, submission } = data;

  const detach = (fileId) =>
    api.delete(`/assignments/${assignment.id}/files/${fileId}`).then(load).catch((e) => setError(e.message));

  return (
    <div>
      <Link to={`/courses/${assignment.course_id}`} className={styles.back}>
        {t("back_to_course")}
      </Link>
      <div className={styles.headRow}>
        <h1>{assignment.title}</h1>
        <span className={`${styles.badge} ${styles[assignment.type]}`}>{t(assignment.type)}</span>
      </div>
      <p className={styles.meta}>
        {t("due")} {fmtDate(assignment.due_at, lang) || t("no_due_date")} · {assignment.points} {t("points")}
      </p>
      {assignment.instructions && (
        <p className={styles.instructions}>{assignment.instructions}</p>
      )}

      <AttachedFiles files={assignment.files} onDetach={assignment.is_teacher ? detach : undefined} />
      {assignment.is_teacher && <TeacherAttach assignment={assignment} onChanged={load} />}

      {assignment.is_teacher ? (
        <GradingTable assignment={assignment} />
      ) : (
        <SubmitBox assignment={assignment} submission={submission} onSubmitted={load} />
      )}
    </div>
  );
}
