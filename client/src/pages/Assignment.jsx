import { useEffect, useState, useCallback } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api.js";
import { useSettings } from "../settings.jsx";
import { fmtDate } from "../i18n.js";
import styles from "./Assignment.module.css";

function SubmitBox({ assignment, submission, onSubmitted }) {
  const { t, lang } = useSettings();
  const [content, setContent] = useState(submission?.content || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const graded = submission?.graded_at != null;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.post(`/assignments/${assignment.id}/submissions`, { content });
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
        <p className={styles.submissionText}>{submission.content}</p>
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
        required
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
          <p className={styles.submissionText}>{s.content}</p>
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

      {assignment.is_teacher ? (
        <GradingTable assignment={assignment} />
      ) : (
        <SubmitBox assignment={assignment} submission={submission} onSubmitted={load} />
      )}
    </div>
  );
}
