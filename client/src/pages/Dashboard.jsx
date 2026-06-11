import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import { useAuth } from "../auth.jsx";
import { useT } from "../settings.jsx";
import styles from "./Dashboard.module.css";

export default function Dashboard() {
  const { user } = useAuth();
  const t = useT();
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
        <h1>{t("your_courses")}</h1>
        <button className={styles.primaryBtn} onClick={() => setShowForm(!showForm)}>
          {showForm ? t("cancel") : isTeacher ? t("new_course") : t("join_course")}
        </button>
      </div>

      {showForm && (
        <form className={styles.form} onSubmit={submit}>
          {isTeacher ? (
            <>
              <input
                placeholder={t("course_name")}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
              <input
                placeholder={t("course_desc")}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </>
          ) : (
            <input
              placeholder={t("course_code")}
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              required
            />
          )}
          <button className={styles.primaryBtn}>
            {isTeacher ? t("create") : t("join")}
          </button>
        </form>
      )}

      {error && <p className={styles.error}>{error}</p>}
      {!courses && !error && <p>{t("loading")}</p>}

      {courses && courses.length === 0 && (
        <p className={styles.empty}>
          {isTeacher ? t("no_courses_teacher") : t("no_courses_student")}
        </p>
      )}

      <div className={styles.grid}>
        {courses?.map((c) => (
          <Link to={`/courses/${c.id}`} key={c.id} className={styles.card}>
            <h3>{c.name}</h3>
            <p className={styles.cardDesc}>{c.description || t("no_description")}</p>
            <p className={styles.cardMeta}>
              {c.is_teacher
                ? `${t("code")}: ${c.code}`
                : `${t("teacher_label")}: ${c.teacher_name}`}
            </p>
          </Link>
        ))}
      </div>
    </div>
  );
}
