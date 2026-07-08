import { useEffect, useState, useCallback, useRef } from "react";
import { Link, useParams, useNavigate } from "react-router-dom";
import { api, downloadFile } from "../api.js";
import { useSettings } from "../settings.jsx";
import { fmtDate, fmtScore } from "../i18n.js";
import { formatGrade, schemeConverts } from "../grading.js";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import CloudImport from "../components/CloudImport.jsx";
import Modal from "../components/Modal.jsx";
import UploadButton from "../components/UploadButton.jsx";
import modalStyles from "../components/Modal.module.css";
import styles from "./Assignment.module.css";

// Stored ISO timestamp → value for a <input type="datetime-local">.
function toLocalInput(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Edit an assignment's details (any type). Question editing for tests is separate.
function EditAssignmentModal({ assignment, onClose, onSaved }) {
  const { t } = useSettings();
  const [title, setTitle] = useState(assignment.title);
  const [instructions, setInstructions] = useState(assignment.instructions || "");
  const [points, setPoints] = useState(assignment.points);
  const [dueAt, setDueAt] = useState(toLocalInput(assignment.due_at));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.patch(`/assignments/${assignment.id}`, {
        title,
        instructions,
        points: Number(points),
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
      });
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className={modalStyles.overlay} onClick={onClose}>
      <div className={modalStyles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={modalStyles.head}>
          <h2>{t("edit_assignment")}</h2>
          <button className={modalStyles.close} onClick={onClose} aria-label={t("cancel")}>×</button>
        </div>
        <form className={modalStyles.form} onSubmit={save}>
          <label className={modalStyles.field}>
            <span className={modalStyles.promptLabel}>{t("field_title")}</span>
            <input placeholder={t("title_ph")} value={title} onChange={(e) => setTitle(e.target.value)} required />
          </label>
          <label className={modalStyles.field}>
            <span className={modalStyles.promptLabel}>{t("field_instructions")}</span>
            <textarea
              placeholder={t("instructions_ph")}
              rows={3}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </label>
          <label className={modalStyles.field}>
            <span className={modalStyles.promptLabel}>{t("field_points")}</span>
            <input
              type="number"
              min="1"
              placeholder={t("points_ph")}
              value={points}
              onChange={(e) => setPoints(e.target.value)}
            />
          </label>
          <label className={modalStyles.field}>
            <span className={modalStyles.promptLabel}>{t("field_due")}</span>
            <input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
          </label>
          {error && <p className={styles.error}>{error}</p>}
          <div className={modalStyles.actions}>
            <button type="button" className={modalStyles.secondary} onClick={onClose}>{t("cancel")}</button>
            <button className={modalStyles.primary} disabled={busy}>{t("save")}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// Files attached to the assignment (the homework material), with an optional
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

// Teacher adds material for an assignment: import from the cloud, or upload a
// file — either way it's attached to the assignment.
function TeacherAttach({ assignment, onChanged }) {
  const { t } = useSettings();
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showUpload, setShowUpload] = useState(false);

  const attachFileId = (fileId) => api.post(`/assignments/${assignment.id}/files`, { file_id: fileId });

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
      await attachFileId(up.file.id);
      setFile(null);
      e.target.reset?.();
      setShowUpload(false);
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const importFromCloud = async (cloudFile) => {
    setError("");
    try {
      await attachFileId(cloudFile.id);
      setShowUpload(false);
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div>
      {/* Cloud import stays visible inline; the device-file form sits in a
          popup behind the Upload button so the assignment view stays focused. */}
      <CloudImport
        courseId={assignment.course_id}
        description={`${t("material_for")} ${assignment.title}`}
        onImported={importFromCloud}
      />
      <UploadButton onClick={() => setShowUpload(true)} />
      {showUpload && (
        <Modal title={t("attach_file")} onClose={() => setShowUpload(false)}>
          <form className={styles.formRow} onSubmit={attach}>
            <input type="file" onChange={(e) => setFile(e.target.files[0] || null)} />
            <button className={styles.primaryBtn} disabled={!file || busy}>
              {busy ? t("uploading") : t("attach_file")}
            </button>
            {error && <p className={styles.error}>{error}</p>}
          </form>
        </Modal>
      )}
    </div>
  );
}

// Turn a saved question from the server into an editable card.
let draftSeq = 0;
const blankCard = () => ({
  key: `d${++draftSeq}`,
  id: null,
  type: "choice",
  prompt: "",
  options: ["", ""],
  correct: 0,
  savedSig: null,
});
const cardFromQuestion = (q) => ({
  key: `q${q.id}`,
  id: q.id,
  type: q.type,
  prompt: q.prompt,
  options: q.type === "choice" && q.options?.length ? [...q.options] : ["", ""],
  correct: q.type === "choice" ? q.correct_index : 0,
  savedSig: null, // set below so we don't re-save an untouched question
});

// A normalized signature of a card's content, used to detect real edits.
const cardSig = (c) =>
  JSON.stringify(
    c.type === "text"
      ? { type: "text", prompt: c.prompt.trim() }
      : {
          type: "choice",
          prompt: c.prompt.trim(),
          options: c.options.map((o) => o.trim()),
          correct: c.correct,
        }
  );

// A card is "complete" — and thus ready to save — once the teacher has written
// the prompt (free response), or the prompt plus at least two options with one
// marked correct (multiple choice).
const cardComplete = (c) => {
  if (!c.prompt.trim()) return false;
  if (c.type === "text") return true;
  const kept = c.options.map((o) => o.trim()).filter(Boolean);
  return kept.length >= 2 && !!c.options[c.correct]?.trim();
};

// Build the request body, dropping blank options and re-pointing correct_index
// at the option actually sent so the index never drifts out of sync.
const cardBody = (c) => {
  if (c.type === "text") return { type: "text", prompt: c.prompt.trim() };
  const kept = [];
  let keptCorrect = -1;
  c.options.forEach((opt, i) => {
    const v = opt.trim();
    if (!v) return;
    if (i === c.correct) keptCorrect = kept.length;
    kept.push(v);
  });
  if (kept.length < 2 || keptCorrect < 0) return null;
  return { type: "choice", prompt: c.prompt.trim(), options: kept, correct_index: keptCorrect };
};

// Teacher builds the test as a list of editable cards. A card is saved to the
// test the moment it's complete and the teacher moves off it (blur); editing a
// saved card and moving off it updates it. "Add question" only appends a new
// blank card — it never commits the one you're on.
function QuestionEditor({ assignment, questions, onChanged }) {
  const { t } = useSettings();
  const [cards, setCards] = useState(() => {
    const initial = (questions || []).map((q) => {
      const c = cardFromQuestion(q);
      return { ...c, savedSig: cardSig(c) };
    });
    return initial.length ? initial : [blankCard()];
  });
  const [error, setError] = useState("");
  const [errorKey, setErrorKey] = useState(null);
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  // The most recent save, so "Publish" can wait for the question the teacher
  // just left to land server-side before asking the server to publish.
  const commitRef = useRef(Promise.resolve());
  // Cards with a save in flight, so a second blur doesn't POST a duplicate.
  const savingRef = useRef(new Set());

  const savedCount = cards.filter((c) => c.id).length;
  const update = (key, patch) =>
    setCards((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  const setOption = (key, i, v) =>
    setCards((cs) =>
      cs.map((c) => (c.key === key ? { ...c, options: c.options.map((x, idx) => (idx === i ? v : x)) } : c))
    );
  const addOption = (key) =>
    setCards((cs) => cs.map((c) => (c.key === key ? { ...c, options: c.options.length >= 6 ? c.options : [...c.options, ""] } : c)));
  const removeOption = (key, i) =>
    setCards((cs) =>
      cs.map((c) => {
        if (c.key !== key || c.options.length <= 2) return c;
        // Keep the "correct" mark pointing at the same option after removal.
        const correct = c.correct === i ? 0 : c.correct > i ? c.correct - 1 : c.correct;
        return { ...c, correct, options: c.options.filter((_, idx) => idx !== i) };
      })
    );

  // Persist a card once it's complete and has actually changed. Runs on blur,
  // so writing a multiple-choice question that isn't finished yet just leaves it
  // as a local draft until the teacher fills in the remaining options.
  const commit = (card) => {
    if (!cardComplete(card)) return Promise.resolve();
    const sig = cardSig(card);
    if (card.id && card.savedSig === sig) return Promise.resolve(); // saved, unchanged
    if (savingRef.current.has(card.key)) return commitRef.current; // already saving
    const body = cardBody(card);
    if (!body) return Promise.resolve();
    setError("");
    setErrorKey(null);
    savingRef.current.add(card.key);
    const knownIds = cardsRef.current.filter((c) => c.id).map((c) => c.id);
    const p = (async () => {
      try {
        const res = card.id
          ? await api.patch(`/assignments/${assignment.id}/questions/${card.id}`, body)
          : await api.post(`/assignments/${assignment.id}/questions`, body);
        // A freshly created question is the one id we didn't know before.
        const newId = card.id || res.questions?.map((q) => q.id).find((qid) => !knownIds.includes(qid));
        setCards((cs) => cs.map((c) => (c.key === card.key ? { ...c, id: newId ?? c.id, savedSig: sig } : c)));
        onChanged();
      } catch (err) {
        setError(err.message);
        setErrorKey(card.key);
      } finally {
        savingRef.current.delete(card.key);
      }
    })();
    commitRef.current = p;
    return p;
  };

  // Fires when focus leaves the whole card, not when moving between its fields.
  const onCardBlur = (card) => (e) => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    commit(card);
  };

  const remove = async (card) => {
    if (!card.id) {
      // Just a local draft — drop it without touching the server.
      setCards((cs) => (cs.length > 1 ? cs.filter((c) => c.key !== card.key) : [blankCard()]));
      return;
    }
    try {
      await api.delete(`/assignments/${assignment.id}/questions/${card.id}`);
      setCards((cs) => {
        const next = cs.filter((c) => c.key !== card.key);
        return next.length ? next : [blankCard()];
      });
      onChanged();
    } catch (err) {
      setError(err.message);
      setErrorKey(card.key);
    }
  };

  // "Add question" only appends a new blank card. Don't pile up empty drafts.
  const last = cards[cards.length - 1];
  const lastEmpty = last && !last.id && !last.prompt.trim();
  const addCard = () => setCards((cs) => [...cs, blankCard()]);

  // Publish enables the moment every question is written: the prompt for free
  // response, or the prompt plus the first two choices for multiple choice (the
  // first choice is the default correct answer). An empty/unfinished question
  // keeps it disabled.
  const canPublish = cards.every(cardComplete);

  const setPublished = async (published) => {
    setError("");
    setErrorKey(null);
    try {
      // Clicking Publish blurs the current card; let that save finish first so
      // the server sees the question before we ask it to publish.
      if (published) await commitRef.current;
      await api.patch(`/assignments/${assignment.id}/publish`, { published });
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className={styles.editor}>
      <div className={styles.publishRow}>
        <h3>{t("questions_heading")} ({savedCount})</h3>
      </div>
      {savedCount === 0 && <p className={styles.meta}>{t("no_questions_yet")}</p>}

      {cards.map((card, i) => (
        <div key={card.key} className={styles.qForm} onBlur={onCardBlur(card)}>
          <div className={styles.qItemHead}>
            <strong>{t("question_label", { n: i + 1 })}</strong>
            <button className={styles.linkBtn} type="button" onClick={() => remove(card)}>
              {t("remove")}
            </button>
          </div>
          <div className={styles.typeRow}>
            <label className={styles.optLabel}>
              <input
                type="radio"
                name={`qtype-${card.key}`}
                checked={card.type === "choice"}
                onChange={() => update(card.key, { type: "choice" })}
              />
              {t("type_choice")}
            </label>
            <label className={styles.optLabel}>
              <input
                type="radio"
                name={`qtype-${card.key}`}
                checked={card.type === "text"}
                onChange={() => update(card.key, { type: "text" })}
              />
              {t("type_text")}
            </label>
          </div>
          <input
            placeholder={t("question_prompt_ph")}
            value={card.prompt}
            onChange={(e) => update(card.key, { prompt: e.target.value })}
          />
          {card.type === "choice" ? (
            <>
              <p className={styles.meta}>{t("mark_correct_hint")}</p>
              {card.options.map((opt, oi) => (
                <div key={oi} className={styles.optInputRow}>
                  <input
                    type="radio"
                    name={`correct-${card.key}`}
                    checked={card.correct === oi}
                    onChange={() => update(card.key, { correct: oi })}
                  />
                  <input
                    placeholder={t("option_ph", { n: oi + 1 })}
                    value={opt}
                    onChange={(e) => setOption(card.key, oi, e.target.value)}
                  />
                  {card.options.length > 2 && (
                    <button type="button" className={styles.linkBtn} onClick={() => removeOption(card.key, oi)}>
                      {t("remove")}
                    </button>
                  )}
                </div>
              ))}
              {card.options.length < 6 && (
                <button type="button" className={styles.secondaryBtn} onClick={() => addOption(card.key)}>
                  {t("add_option")}
                </button>
              )}
            </>
          ) : (
            <p className={styles.meta}>{t("text_question_hint")}</p>
          )}
          {errorKey === card.key && error && <p className={styles.error}>{error}</p>}
        </div>
      ))}

      {error && errorKey === null && <p className={styles.error}>{error}</p>}
      <div className={styles.editorFooter}>
        <button type="button" className={styles.primaryBtn} disabled={lastEmpty} onClick={addCard}>
          {t("add_question")}
        </button>
        <button
          type="button"
          className={styles.primaryBtn}
          disabled={!canPublish}
          onClick={() => setPublished(true)}
        >
          {t("publish_test")}
        </button>
      </div>
    </div>
  );
}

// Student takes the test. Submit stays disabled until every question is answered.
// Correct/wrong colouring appears only once the submission has been graded.
function TestTaker({ assignment, questions, submission, onSubmitted }) {
  const { t, gradingScheme } = useSettings();
  const graded = submission?.graded_at != null;
  const [answers, setAnswers] = useState(submission?.answers || {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const isAnswered = (q) =>
    q.type === "text"
      ? typeof answers[q.id] === "string" && answers[q.id].trim() !== ""
      : answers[q.id] !== undefined;
  const allAnswered = questions.length > 0 && questions.every(isAnswered);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await api.post(`/assignments/${assignment.id}/submissions`, { answers });
      onSubmitted();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // An unpublished or question-less test isn't ready for students yet.
  if (!assignment.published || questions.length === 0) {
    return <p className={styles.meta}>{t("test_not_ready")}</p>;
  }

  if (graded) {
    const correct = questions.filter((q) => submission.marks?.[q.id]).length;
    return (
      <div className={styles.testBlock}>
        <div className={styles.scoreBanner}>
          <span className={styles.scoreBig}>
            {formatGrade(submission.grade, assignment.points, gradingScheme)}
            {schemeConverts(gradingScheme) && ` (${fmtScore(submission.grade)}/${assignment.points})`}
          </span>
          <span className={styles.meta}>
            {t("your_score")} · {t("n_of_m_correct", { correct, total: questions.length })}
          </span>
        </div>
        {submission.feedback && <p className={styles.feedback}>“{submission.feedback}”</p>}
        {questions.map((q, i) => {
          const chosen = submission.answers?.[q.id];
          return (
            <div key={q.id} className={styles.question}>
              <p className={styles.qPrompt}>{t("question_label", { n: i + 1 })}. {q.prompt}</p>
              {q.type === "text" ? (
                <div className={`${styles.option} ${submission.marks?.[q.id] ? styles.optCorrect : styles.optWrong}`}>
                  <span>{chosen || "—"}</span>
                  <span className={styles.mark}>{submission.marks?.[q.id] ? "✓" : "✗"}</span>
                </div>
              ) : (
                <ul className={styles.optionList}>
                  {q.options.map((opt, oi) => {
                    const isCorrect = oi === q.correct_index;
                    const isWrongChoice = oi === chosen && !isCorrect;
                    const cls = isCorrect ? styles.optCorrect : isWrongChoice ? styles.optWrong : "";
                    return (
                      <li key={oi} className={`${styles.option} ${cls}`}>
                        <span>{opt}</span>
                        {isCorrect && <span className={styles.mark}>✓</span>}
                        {isWrongChoice && <span className={styles.mark}>✗</span>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  // Already submitted (awaiting grade): hide the test, just confirm it's in.
  if (submission) {
    return (
      <div className={styles.testBlock}>
        <p className={styles.submittedMsg}>
          <span className={styles.submittedCheck}>✓</span> {t("test_submitted")}
        </p>
      </div>
    );
  }

  return (
    <div className={styles.testBlock}>
      <h3>{t("take_test")}</h3>
      {questions.map((q, i) => (
        <div key={q.id} className={styles.question}>
          <p className={styles.qPrompt}>{t("question_label", { n: i + 1 })}. {q.prompt}</p>
          {q.type === "text" ? (
            <textarea
              className={styles.textAnswer}
              rows={3}
              placeholder={t("short_answer_ph")}
              value={answers[q.id] || ""}
              onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
            />
          ) : (
            <ul className={styles.optionList}>
              {q.options.map((opt, oi) => (
                <li key={oi} className={styles.option}>
                  <label className={styles.optLabel}>
                    <input
                      type="radio"
                      name={`q-${q.id}`}
                      checked={answers[q.id] === oi}
                      onChange={() => setAnswers((a) => ({ ...a, [q.id]: oi }))}
                    />
                    {opt}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {error && <p className={styles.error}>{error}</p>}
      {!allAnswered && <p className={styles.meta}>{t("answer_all_hint")}</p>}
      <button className={styles.primaryBtn} disabled={!allAnswered || busy} onClick={submit}>
        {busy ? t("submitting") : t("submit_test")}
      </button>
    </div>
  );
}

// Student turns in a file (uploaded or imported from the cloud) and/or a link.
function FileSubmit({ assignment, submission, onSubmitted }) {
  const { t, lang, gradingScheme } = useSettings();
  const [linkUrl, setLinkUrl] = useState(submission?.link_url || "");
  const [file, setFile] = useState(null);
  const [cloudFile, setCloudFile] = useState(null); // { id, original_name } imported from cloud
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const graded = submission?.graded_at != null;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      let fileId = cloudFile?.id || submission?.file_id || null;
      if (file) {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("description", `${t("submission_for")} ${assignment.title}`);
        const up = await api.upload(`/courses/${assignment.course_id}/files`, fd);
        fileId = up.file.id;
      }
      await api.post(`/assignments/${assignment.id}/submissions`, {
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
          {t("grade")}: {formatGrade(submission.grade, assignment.points, gradingScheme)}
          {schemeConverts(gradingScheme) && ` (${fmtScore(submission.grade)}/${assignment.points})`}
        </h3>
        {submission.feedback && <p className={styles.feedback}>“{submission.feedback}”</p>}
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

  const canSubmit = Boolean(file || cloudFile || submission?.file_id || linkUrl.trim());

  return (
    <form className={styles.submitForm} onSubmit={submit}>
      <h3>{submission ? t("update_submission") : t("attach_or_link")}</h3>
      {submission && (
        <p className={styles.meta}>{t("submitted_note", { date: fmtDate(submission.submitted_at, lang) })}</p>
      )}
      {/* Cloud import stays visible inline (students submit straight from
          Drive); picking a device file happens in the Upload popup. The picked
          file is shown below and turned in with the inline Submit button. */}
      <CloudImport
        courseId={assignment.course_id}
        description={`${t("submission_for")} ${assignment.title}`}
        onImported={(f) => { setCloudFile(f); setFile(null); setShowUpload(false); }}
      />
      <UploadButton onClick={() => setShowUpload(true)} />
      {showUpload && (
        <Modal title={t("upload_file_label")} onClose={() => setShowUpload(false)}>
          <label className={styles.meta}>{t("upload_file_label")}</label>
          <input
            type="file"
            onChange={(e) => { setFile(e.target.files[0] || null); setCloudFile(null); setShowUpload(false); }}
          />
        </Modal>
      )}
      {file ? (
        <p className={styles.meta}>{t("current_file")}: {file.name}</p>
      ) : cloudFile ? (
        <p className={styles.meta}>{t("current_file")}: {cloudFile.original_name}</p>
      ) : (
        submission?.file_id && (
          <p className={styles.meta}>{t("current_file")}: {submission.file_name}</p>
        )
      )}
      <input
        placeholder={t("submission_link_ph")}
        value={linkUrl}
        onChange={(e) => setLinkUrl(e.target.value)}
      />
      {error && <p className={styles.error}>{error}</p>}
      <button className={styles.primaryBtn} disabled={busy || !canSubmit}>
        {busy ? t("submitting") : submission ? t("resubmit") : t("submit")}
      </button>
    </form>
  );
}

// The body of the test grader (shown when a submission row is expanded): the
// teacher marks each answer ✓/✗ — MC answers are pre-marked from the correct
// option, free-text answers start unmarked — then submits the computed grade.
function TestGrader({ assignment, questions, submission, onGraded }) {
  const { t } = useSettings();
  const [marks, setMarks] = useState(() => (submission.marks ? { ...submission.marks } : {}));
  const [finalOverride, setFinalOverride] = useState(
    submission.graded_at != null && submission.grade != null ? String(submission.grade) : null
  );
  const [feedback, setFeedback] = useState(submission.feedback || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const mark = (qid, value) => {
    setMarks((m) => ({ ...m, [qid]: value }));
    setFinalOverride(null); // back to following the auto score
  };

  const allMarked = questions.every((q) => typeof marks[q.id] === "boolean");
  const correct = questions.filter((q) => marks[q.id]).length;
  // Auto final score = proportion correct × points; the teacher can override it.
  const autoScore = questions.length
    ? Math.round((correct / questions.length) * assignment.points * 10) / 10
    : 0;
  const finalScore = finalOverride != null ? finalOverride : String(fmtScore(autoScore));

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await api.patch(`/submissions/${submission.id}/grade`, {
        grade: Number(finalScore),
        feedback,
        marks,
      });
      onGraded();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className={styles.graderBody}>
      {questions.map((q, i) => {
        const chosen = submission.answers?.[q.id];
        const answerText = q.type === "text" ? (chosen || "—") : (q.options[chosen] ?? "—");
        return (
          <div key={q.id} className={styles.gradeQuestion}>
            <p className={styles.qPrompt}>{t("question_label", { n: i + 1 })}. {q.prompt}</p>
            <div className={styles.gradeAnswerRow}>
              <span className={styles.gradeAnswer}>{answerText}</span>
              <span className={styles.markBtns}>
                <button
                  type="button"
                  aria-label={t("mark_right")}
                  className={`${styles.markBtn} ${marks[q.id] === true ? styles.markRightOn : ""}`}
                  onClick={() => mark(q.id, true)}
                >
                  ✓
                </button>
                <button
                  type="button"
                  aria-label={t("mark_wrong")}
                  className={`${styles.markBtn} ${marks[q.id] === false ? styles.markWrongOn : ""}`}
                  onClick={() => mark(q.id, false)}
                >
                  ✗
                </button>
              </span>
            </div>
          </div>
        );
      })}
      <input
        className={styles.feedbackInput}
        placeholder={t("feedback_ph")}
        value={feedback}
        onChange={(e) => setFeedback(e.target.value)}
      />
      {error && <p className={styles.error}>{error}</p>}
      <div className={styles.gradeFooter}>
        <span className={styles.finalScoreRow}>
          <label className={styles.meta}>{t("final_score")}</label>
          <input
            type="number"
            min="0"
            max={assignment.points}
            step="0.1"
            className={styles.scoreInput}
            value={finalScore}
            onChange={(e) => setFinalOverride(e.target.value)}
          />
          <span className={styles.meta}>
            / {assignment.points} · {t("n_of_m_correct", { correct, total: questions.length })}
          </span>
        </span>
        <button className={styles.primaryBtn} type="button" disabled={!allMarked || busy} onClick={submit}>
          {busy ? t("submitting") : t("submit_graded_test")}
        </button>
      </div>
      {!allMarked && <p className={styles.meta}>{t("mark_all_hint")}</p>}
    </div>
  );
}

// A collapsed bar for one test submission — student name + graded status/score.
// The full grader only opens when the teacher clicks it; graded ones reopen to
// "grade again".
function TestSubmissionRow({ assignment, questions, submission, onGraded }) {
  const { t, lang, gradingScheme } = useSettings();
  const [expanded, setExpanded] = useState(false);
  const graded = submission.graded_at != null;

  return (
    <div className={styles.subCard}>
      <div className={styles.subBar}>
        <span className={styles.subBarName}>
          <strong>{submission.student_name}</strong>
          <span className={styles.meta}>{fmtDate(submission.submitted_at, lang)}</span>
        </span>
        <span className={styles.subBarStatus}>
          {graded ? (
            <span className={styles.gradedBadge}>
              {t("graded")}: {formatGrade(submission.grade, assignment.points, gradingScheme)}
            </span>
          ) : (
            <span className={styles.awaitingBadge}>{t("not_graded")}</span>
          )}
          <button
            type="button"
            className={styles.subActionBtn}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? t("close") : graded ? t("grade_again") : t("grade_btn")}
          </button>
        </span>
      </div>
      {expanded && (
        <TestGrader
          assignment={assignment}
          questions={questions}
          submission={submission}
          onGraded={() => {
            onGraded();
            setExpanded(false);
          }}
        />
      )}
    </div>
  );
}

function GradingTable({ assignment, questions }) {
  const { t, lang, gradingScheme } = useSettings();
  const isTest = assignment.type === "test";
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
        grade: Number(draft.grade ?? sub.grade ?? 0),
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
      {subs.map((s) =>
        isTest ? (
          <TestSubmissionRow key={s.id} assignment={assignment} questions={questions} submission={s} onGraded={load} />
        ) : (
          <div key={s.id} className={styles.subCard}>
            <div className={styles.subHead}>
              <strong>{s.student_name}</strong>
              <span className={styles.meta}>{fmtDate(s.submitted_at, lang)}</span>
              {s.graded_at && (
                <span className={styles.gradedBadge}>
                  {t("graded")}: {formatGrade(s.grade, assignment.points, gradingScheme, { bare: true })}
                </span>
              )}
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
        )
      )}
    </div>
  );
}

export default function Assignment() {
  const { assignmentId } = useParams();
  const navigate = useNavigate();
  const { t, lang } = useSettings();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmReopen, setConfirmReopen] = useState(false);
  const [showEdit, setShowEdit] = useState(false);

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
  const isTest = assignment.type === "test";
  const questions = assignment.questions || [];

  const detach = (fileId) =>
    api.delete(`/assignments/${assignment.id}/files/${fileId}`).then(load).catch((e) => setError(e.message));

  const deleteAssignment = async () => {
    await api.delete(`/assignments/${assignment.id}`);
    navigate(`/courses/${assignment.course_id}`);
  };

  // Reopen a published test for editing — discards all submissions/grades.
  const reopenTest = async () => {
    await api.post(`/assignments/${assignment.id}/reopen`);
    setConfirmReopen(false);
    load();
  };

  return (
    <div>
      <Link to={`/courses/${assignment.course_id}`} className={styles.back}>
        {t("back_to_course")}
      </Link>
      <div className={styles.headRow}>
        <h1>{assignment.title}</h1>
        <span className={`${styles.badge} ${styles[assignment.type]}`}>{t(assignment.type)}</span>
        {assignment.is_teacher && (
          <span className={styles.headActions}>
            <button className={styles.headBtn} onClick={() => setShowEdit(true)}>
              {t("edit_description")}
            </button>
            <button
              className={`${styles.headBtn} ${styles.headBtnDanger}`}
              onClick={() => setConfirmDelete(true)}
            >
              {t("delete_assignment")}
            </button>
          </span>
        )}
      </div>
      <p className={styles.meta}>
        {t("due")} {fmtDate(assignment.due_at, lang) || t("no_due_date")} · {assignment.points} {t("points")}
      </p>
      {/* Reopen-for-editing sits right on top of the test description (it warns
          it discards submissions). Only shown for a published test's teacher. */}
      {assignment.is_teacher && isTest && assignment.published && (
        <div className={styles.editBar}>
          <button className={styles.headBtn} onClick={() => setConfirmReopen(true)}>
            {t("edit_test")}
          </button>
        </div>
      )}
      {assignment.instructions && (
        <p className={styles.instructions}>{assignment.instructions}</p>
      )}

      <AttachedFiles files={assignment.files} onDetach={assignment.is_teacher ? detach : undefined} />

      {assignment.is_teacher ? (
        isTest ? (
          // Published test: show only the submissions to grade (not the editor).
          // The "Edit test" action (which warns it discards submissions) sits up
          // above, right on top of the description.
          assignment.published ? (
            <GradingTable assignment={assignment} questions={questions} />
          ) : (
            <QuestionEditor assignment={assignment} questions={questions} onChanged={load} />
          )
        ) : (
          <>
            <TeacherAttach assignment={assignment} onChanged={load} />
            <GradingTable assignment={assignment} questions={questions} />
          </>
        )
      ) : isTest ? (
        <TestTaker assignment={assignment} questions={questions} submission={submission} onSubmitted={load} />
      ) : (
        <FileSubmit assignment={assignment} submission={submission} onSubmitted={load} />
      )}

      {confirmDelete && (
        <ConfirmDialog
          title={t("delete_assignment")}
          message={t("confirm_delete_assignment")}
          confirmLabel={t("delete_assignment")}
          danger
          onConfirm={deleteAssignment}
          onClose={() => setConfirmDelete(false)}
        />
      )}
      {confirmReopen && (
        <ConfirmDialog
          title={t("edit_test")}
          message={t("confirm_edit_test")}
          confirmLabel={t("edit_test")}
          danger
          onConfirm={reopenTest}
          onClose={() => setConfirmReopen(false)}
        />
      )}
      {showEdit && (
        <EditAssignmentModal
          assignment={assignment}
          onClose={() => setShowEdit(false)}
          onSaved={() => {
            setShowEdit(false);
            load();
          }}
        />
      )}
    </div>
  );
}
