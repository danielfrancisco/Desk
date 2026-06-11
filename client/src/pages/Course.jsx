import { useEffect, useState, useCallback } from "react";
import { Link, useParams } from "react-router-dom";
import { api, downloadFile } from "../api.js";
import styles from "./Course.module.css";

const TABS = ["assignments", "files", "announcements", "people"];

const fmtDate = (d) =>
  d ? new Date(d).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "No due date";

const fmtSize = (bytes) => {
  const b = Number(bytes);
  if (b > 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  if (b > 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${b} B`;
};

function Assignments({ courseId, isTeacher }) {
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
          {showForm ? "Cancel" : "+ New assignment"}
        </button>
      )}
      {showForm && (
        <form className={styles.stackForm} onSubmit={submit}>
          <input placeholder="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
          <textarea placeholder="Instructions" rows={3} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} />
          <div className={styles.formRow}>
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              <option value="homework">Homework</option>
              <option value="test">Test</option>
              <option value="activity">Activity</option>
            </select>
            <input type="number" min="1" placeholder="Points" value={form.points} onChange={(e) => setForm({ ...form, points: e.target.value })} />
            <input type="datetime-local" value={form.due_at} onChange={(e) => setForm({ ...form, due_at: e.target.value })} />
          </div>
          <button className={styles.primaryBtn}>Create</button>
        </form>
      )}
      {error && <p className={styles.error}>{error}</p>}
      {!items && <p>Loading…</p>}
      {items?.length === 0 && <p className={styles.empty}>No assignments yet.</p>}
      <ul className={styles.list}>
        {items?.map((a) => (
          <li key={a.id} className={styles.listItem}>
            <Link to={`/assignments/${a.id}`} className={styles.itemTitle}>
              {a.title}
            </Link>
            <span className={`${styles.badge} ${styles[a.type]}`}>{a.type}</span>
            <span className={styles.itemMeta}>
              {fmtDate(a.due_at)} · {a.points} pts
              {!isTeacher && a.submitted && (
                <span className={styles.submitted}>
                  {" "}· {a.grade != null ? `Grade: ${a.grade}` : "Submitted"}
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
        <input placeholder="Search files…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className={styles.primaryBtn}>Search</button>
      </form>

      <form className={styles.stackForm} onSubmit={uploadFile}>
        <div className={styles.formRow}>
          <input type="file" onChange={(e) => setFile(e.target.files[0] || null)} />
          <input placeholder="Description (helps search & the AI find it)" value={description} onChange={(e) => setDescription(e.target.value)} />
          <button className={styles.primaryBtn} disabled={!file || busy}>
            {busy ? "Uploading…" : "Upload"}
          </button>
        </div>
      </form>

      {error && <p className={styles.error}>{error}</p>}
      {!items && <p>Loading…</p>}
      {items?.length === 0 && <p className={styles.empty}>No files found.</p>}
      <ul className={styles.list}>
        {items?.map((f) => (
          <li key={f.id} className={styles.listItem}>
            <button className={styles.fileLink} onClick={() => downloadFile(f.id, f.original_name)}>
              {f.original_name}
            </button>
            <span className={styles.itemMeta}>
              {f.description && `${f.description} · `}
              {fmtSize(f.size_bytes)} · by {f.uploader_name}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Announcements({ courseId, isTeacher }) {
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
          {showForm ? "Cancel" : "+ New announcement"}
        </button>
      )}
      {showForm && (
        <form className={styles.stackForm} onSubmit={submit}>
          <input placeholder="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
          <textarea placeholder="Message" rows={3} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          <button className={styles.primaryBtn}>Post</button>
        </form>
      )}
      {error && <p className={styles.error}>{error}</p>}
      {!items && <p>Loading…</p>}
      {items?.length === 0 && <p className={styles.empty}>No announcements yet.</p>}
      {items?.map((a) => (
        <article key={a.id} className={styles.announcement}>
          <h3>{a.title}</h3>
          <p className={styles.announcementBody}>{a.body}</p>
          <p className={styles.itemMeta}>
            {a.author_name} · {fmtDate(a.created_at)}
          </p>
        </article>
      ))}
    </div>
  );
}

export default function Course() {
  const { courseId } = useParams();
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
  if (!course) return <p>Loading…</p>;

  return (
    <div>
      <Link to="/" className={styles.back}>← All courses</Link>
      <h1>{course.name}</h1>
      <p className={styles.courseDesc}>{course.description}</p>
      {course.is_teacher && (
        <p className={styles.code}>
          Join code: <strong>{course.code}</strong>
        </p>
      )}

      <nav className={styles.tabs}>
        {TABS.map((t) => (
          <button
            key={t}
            className={t === tab ? styles.tabActive : styles.tab}
            onClick={() => setTab(t)}
          >
            {t[0].toUpperCase() + t.slice(1)}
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
            <span className={`${styles.badge} ${styles.teacherBadge}`}>teacher</span>
          </li>
          {course.students.map((s) => (
            <li key={s.id} className={styles.listItem}>
              <span className={styles.itemTitle}>{s.name}</span>
              <span className={styles.itemMeta}>{s.email}</span>
            </li>
          ))}
          {course.students.length === 0 && (
            <p className={styles.empty}>No students enrolled yet.</p>
          )}
        </ul>
      )}
    </div>
  );
}
