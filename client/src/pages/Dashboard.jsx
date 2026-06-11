import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import { useAuth } from "../auth.jsx";
import styles from "./Dashboard.module.css";

export default function Dashboard() {
  const { user } = useAuth();
  const isTeacher = user.role === "teacher";
  const [courses, setCourses] = useState(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", description: "", code: "" });
  const [showForm, setShowForm] = useState(false);

  const load = () =>
    api
      .get("/courses")
      .then((d) => setCourses(d.courses))
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      if (isTeacher) {
        await api.post("/courses", { name: form.name, description: form.description });
      } else {
        await api.post("/courses/join", { code: form.code });
      }
      setForm({ name: "", description: "", code: "" });
      setShowForm(false);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div>
      <div className={styles.headRow}>
        <h1>Your courses</h1>
        <button className={styles.primaryBtn} onClick={() => setShowForm(!showForm)}>
          {showForm ? "Cancel" : isTeacher ? "+ New course" : "+ Join course"}
        </button>
      </div>

      {showForm && (
        <form className={styles.form} onSubmit={submit}>
          {isTeacher ? (
            <>
              <input
                placeholder="Course name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
              <input
                placeholder="Short description (optional)"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </>
          ) : (
            <input
              placeholder="Course code (ask your teacher)"
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              required
            />
          )}
          <button className={styles.primaryBtn}>
            {isTeacher ? "Create" : "Join"}
          </button>
        </form>
      )}

      {error && <p className={styles.error}>{error}</p>}
      {!courses && !error && <p>Loading…</p>}

      {courses && courses.length === 0 && (
        <p className={styles.empty}>
          {isTeacher
            ? "No courses yet — create your first one."
            : "You're not in any course yet. Join one with a course code."}
        </p>
      )}

      <div className={styles.grid}>
        {courses?.map((c) => (
          <Link to={`/courses/${c.id}`} key={c.id} className={styles.card}>
            <h3>{c.name}</h3>
            <p className={styles.cardDesc}>{c.description || "No description"}</p>
            <p className={styles.cardMeta}>
              {c.is_teacher ? `Code: ${c.code}` : `Teacher: ${c.teacher_name}`}
            </p>
          </Link>
        ))}
      </div>
    </div>
  );
}
