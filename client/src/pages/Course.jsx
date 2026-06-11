import { useEffect, useState, useCallback } from "react";
import { Link, useParams } from "react-router-dom";
import { api, downloadFile } from "../api.js";
import { useSettings } from "../settings.jsx";
import { fmtDate } from "../i18n.js";
import styles from "./Course.module.css";

const TABS = ["assignments", "files", "announcements", "people"];

const fmtSize = (bytes) => {
  const b = Number(bytes);
  if (b > 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  if (b > 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${b} B`;
};

function Assignments({ courseId, isTeacher }) {
  const { t, lang } = useSettings();
  const [items, setItems] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ title: "", instructions: "", type: "homework", points: 100, due_at: "" });
  const [error, setError] = useState("");

  const load = useCallback(
    () => api.get(`/courses/${courseId}/assignments`).then((d) => setItems(d.assignments)),
    [courseId]
  );
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      await api.post(`/courses/${courseId}/assignments`, {
        ...form,
        points: Number(form.points),
        due_at: form.due_at ? new Date(form.due_at).toISOString() : null,
      });
      setShowForm(false);
      setForm({ title: "", instructions: "", type: "homework", points: 100, due_at: "" });
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div>
      {isTeacher && (
        <button className={styles.primaryBtn} onClick={() => setShowForm(!showForm)}>
          {showForm ? t("cancel") : t("new_assignment")}
        </button>
      )}
      {showForm && (
        <form className={styles.stackForm} onSubmit={submit}>
          <input placeholder={t("title_ph")} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
          <textarea placeholder={t("instructions_ph")} rows={3} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} />
          <div className={styles.formRow}>
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {["homework", "test", "activity"].map((type) => (
                <option key={type} value={type}>{t(type)}</option>
              ))}
            </select>
            <input type="number" min="1" placeholder={t("points_ph")} value={form.points} onChange={(e) => setForm({ ...form, points: e.target.value })} />
            <input type="datetime-local" value={form.due_at} onChange={(e) => setForm({ ...form, due_at: e.target.value })} />
          </div>
          <button className={styles.primaryBtn}>{t("create")}</button>
        </form>
      )}
      {error && <p className={styles.error}>{error}</p>}
      {!items && <p>{t("loading")}</p>}
      {items?.length === 0 && <p className={styles.empty}>{t("no_assignments")}</p>}
      <ul className={styles.list}>
        {items?.map((a) => (
          <li key={a.id} className={styles.listItem}>
            <Link to={`/assignments/${a.id}`} className={styles.itemTitle}>
              {a.title}
            </Link>
            <span className={`${styles.badge} ${styles[a.type]}`}>{t(a.type)}</span>
            <span className={styles.itemMeta}>
              {fmtDate(a.due_at, lang) || t("no_due_date")} · {a.points} {t("pts")}
              {!isTeacher && a.submitted && (
                <span className={styles.submitted}>
                  {" "}· {a.grade != null ? `${t("grade")}: ${a.grade}` : t("submitted")}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Files({ courseId }) {
  const { t } = useSettings();
  const [items, setItems] = useState(null);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const [file, setFile] = useState(null);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    (search = "") =>
      api
        .get(`/courses/${courseId}/files${search ? `?q=${encodeURIComponent(search)}` : ""}`)
        .then((d) => setItems(d.files)),
    [courseId]
  );
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const search = (e) => {
    e.preventDefault();
    load(q).catch((err) => setError(err.message));
  };

  const uploadFile = async (e) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("description", description);
      await api.upload(`/courses/${courseId}/files`, fd);
      setFile(null);
      setDescription("");
      e.target.reset?.();
      load(q);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <form className={styles.formRow} onSubmit={search}>
        <input placeholder={t("search_files")} value={q} onChange={(e) => setQ(e.target.value)} />
        <button className={styles.primaryBtn}>{t("search")}</button>
      </form>

      <form className={styles.stackForm} onSubmit={uploadFile}>
        <div className={styles.formRow}>
          <input type="file" onChange={(e) => setFile(e.target.files[0] || null)} />
          <input placeholder={t("file_desc_ph")} value={description} onChange={(e) => setDescription(e.target.value)} />
          <button className={styles.primaryBtn} disabled={!file || busy}>
            {busy ? t("uploading") : t("upload")}
          </button>
        </div>
      </form>

      {error && <p className={styles.error}>{error}</p>}
      {!items && <p>{t("loading")}</p>}
      {items?.length === 0 && <p className={styles.empty}>{t("no_files")}</p>}
      <ul className={styles.list}>
        {items?.map((f) => (
          <li key={f.id} className={styles.listItem}>
            <button className={styles.fileLink} onClick={() => downloadFile(f.id, f.original_name)}>
              {f.original_name}
            </button>
            <span className={styles.itemMeta}>
              {f.description && `${f.description} · `}
              {fmtSize(f.size_bytes)} · {t("by")} {f.uploader_name}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Announcements({ courseId, isTeacher }) {
  const { t, lang } = useSettings();
  const [items, setItems] = useState(null);
  const [form, setForm] = useState({ title: "", body: "" });
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(
    () => api.get(`/courses/${courseId}/announcements`).then((d) => setItems(d.announcements)),
    [courseId]
  );
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const submit = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/courses/${courseId}/announcements`, form);
      setForm({ title: "", body: "" });
      setShowForm(false);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div>
      {isTeacher && (
        <button className={styles.primaryBtn} onClick={() => setShowForm(!showForm)}>
          {showForm ? t("cancel") : t("new_announcement")}
        </button>
      )}
      {showForm && (
        <form className={styles.stackForm} onSubmit={submit}>
          <input placeholder={t("title_ph")} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
          <textarea placeholder={t("message_ph")} rows={3} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          <button className={styles.primaryBtn}>{t("post")}</button>
        </form>
      )}
      {error && <p className={styles.error}>{error}</p>}
      {!items && <p>{t("loading")}</p>}
      {items?.length === 0 && <p className={styles.empty}>{t("no_announcements")}</p>}
      {items?.map((a) => (
        <article key={a.id} className={styles.announcement}>
          <h3>{a.title}</h3>
          <p className={styles.announcementBody}>{a.body}</p>
          <p className={styles.itemMeta}>
            {a.author_name} · {fmtDate(a.created_at, lang)}
          </p>
        </article>
      ))}
    </div>
  );
}

export default function Course() {
  const { courseId } = useParams();
  const { t } = useSettings();
  const [course, setCourse] = useState(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("assignments");

  useEffect(() => {
    api
      .get(`/courses/${courseId}`)
      .then((d) => setCourse(d.course))
      .catch((e) => setError(e.message));
  }, [courseId]);

  if (error) return <p className={styles.error}>{error}</p>;
  if (!course) return <p>{t("loading")}</p>;

  return (
    <div>
      <Link to="/" className={styles.back}>{t("all_courses")}</Link>
      <h1>{course.name}</h1>
      <p className={styles.courseDesc}>{course.description}</p>
      {course.is_teacher && (
        <p className={styles.code}>
          {t("join_code")} <strong>{course.code}</strong>
        </p>
      )}

      <nav className={styles.tabs}>
        {TABS.map((name) => (
          <button
            key={name}
            className={name === tab ? styles.tabActive : styles.tab}
            onClick={() => setTab(name)}
          >
            {t(`tab_${name}`)}
          </button>
        ))}
      </nav>

      {tab === "assignments" && <Assignments courseId={courseId} isTeacher={course.is_teacher} />}
      {tab === "files" && <Files courseId={courseId} />}
      {tab === "announcements" && <Announcements courseId={courseId} isTeacher={course.is_teacher} />}
      {tab === "people" && (
        <ul className={styles.list}>
          <li className={styles.listItem}>
            <span className={styles.itemTitle}>{course.teacher_name}</span>
            <span className={`${styles.badge} ${styles.teacherBadge}`}>{t("teacher").toLowerCase()}</span>
          </li>
          {course.students.map((s) => (
            <li key={s.id} className={styles.listItem}>
              <span className={styles.itemTitle}>{s.name}</span>
              <span className={styles.itemMeta}>{s.email}</span>
            </li>
          ))}
          {course.students.length === 0 && (
            <p className={styles.empty}>{t("no_students")}</p>
          )}
        </ul>
      )}
    </div>
  );
}
