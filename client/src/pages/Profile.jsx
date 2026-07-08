import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, setToken } from "../api.js";
import { useAuth } from "../auth.jsx";
import { useSettings } from "../settings.jsx";
import { fmtDate } from "../i18n.js";
import { formatGrade, formatPercent } from "../grading.js";
import styles from "./Profile.module.css";

const initialsOf = (name) =>
  (name || "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase() || "?";


// Change your password while signed in (verifies the current one server-side).
function ChangePassword() {
  const { t } = useSettings();
  const [form, setForm] = useState({ current_password: "", new_password: "" });
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setMsg("");
    setBusy(true);
    try {
      // Changing the password revokes every session; the server hands this one
      // a fresh token so the user stays signed in here.
      const d = await api.post("/auth/change-password", form);
      if (d?.token) setToken(d.token);
      setForm({ current_password: "", new_password: "" });
      setMsg(t("password_changed"));
      setOpen(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2>{t("change_password")}</h2>
        <button className={styles.smallBtn} onClick={() => setOpen((o) => !o)}>
          {open ? t("cancel") : t("change_password")}
        </button>
      </div>
      {msg && <p className={styles.ok}>{msg}</p>}
      {open && (
        <form className={styles.pwForm} onSubmit={submit}>
          <input
            type="password"
            placeholder={t("current_password")}
            value={form.current_password}
            onChange={(e) => setForm({ ...form, current_password: e.target.value })}
            required
          />
          <input
            type="password"
            placeholder={t("new_password")}
            value={form.new_password}
            minLength={8}
            onChange={(e) => setForm({ ...form, new_password: e.target.value })}
            required
          />
          {error && <p className={styles.error}>{error}</p>}
          <button className={styles.primaryBtn} disabled={busy}>
            {t("update_password")}
          </button>
        </form>
      )}
    </section>
  );
}

// "Log out everywhere": revokes every outstanding session for the account
// (including this one), then returns to the login page.
function LogoutEverywhere() {
  const { t } = useSettings();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      await api.post("/auth/logout-all");
    } catch {
      /* token may already be dead — logging out locally is the goal either way */
    }
    logout();
};

  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <h2>{t("logout_everywhere")}</h2>
        <button className={styles.smallBtn} onClick={run} disabled={busy}>
          {t("logout_everywhere")}
        </button>
      </div>
      <p className={styles.empty}>{t("logout_everywhere_hint")}</p>
    </section>
  );
}

function StudentGrades({ grades }) {
  const { t, gradingScheme } = useSettings();
  if (!grades.length) return <p className={styles.empty}>{t("no_grades_yet")}</p>;
  return (
    <div className={styles.gradeCourses}>
      {grades.map((c) => (
        <div key={c.course_id}>
          <div className={styles.gradeCourseHead}>
            <Link to={`/courses/${c.course_id}`} className={styles.courseLink}>
              {c.course_name}
            </Link>
            <strong>{formatPercent(c.percent, gradingScheme)}</strong>
          </div>
          <ul className={styles.gradeList}>
            {c.assignments.map((a, i) => (
              <li key={i}>
                <span>{a.title}</span>
                <span className={styles.muted}>
                  {formatGrade(a.grade, a.points, gradingScheme)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function TeacherGrades({ courses }) {
  const { t, gradingScheme } = useSettings();
  if (!courses.length) return <p className={styles.empty}>{t("no_grades_yet")}</p>;
  return (
    <div className={styles.gradeCourses}>
      {courses.map((c) => (
        <div key={c.course_id}>
          <div className={styles.gradeCourseHead}>
            <Link to={`/courses/${c.course_id}`} className={styles.courseLink}>
              {c.course_name}
            </Link>
          </div>
          {c.students.length === 0 || c.assignments.length === 0 ? (
            <p className={styles.empty}>{t("no_graded_assignments")}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.gradebook}>
                <thead>
                  <tr>
                    <th>{t("gradebook_student")}</th>
                    {c.assignments.map((a) => (
                      <th key={a.id}>
                        {a.title}
                        <span className={styles.colMax}>/{a.points}</span>
                      </th>
                    ))}
                    <th>{t("grade_overall")}</th>
                  </tr>
                </thead>
                <tbody>
                  {c.students.map((s) => (
                    <tr key={s.id}>
                      <td>{s.name}</td>
                      {c.assignments.map((a) => (
                        <td key={a.id} className={styles.cell}>
                          {formatGrade(s.grades[a.id], a.points, gradingScheme, { bare: true })}
                        </td>
                      ))}
                      <td className={styles.cell}>
                        <strong>{formatPercent(s.percent, gradingScheme)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Upcoming({ items }) {
  const { t, lang } = useSettings();
  if (!items.length) return <p className={styles.empty}>{t("nothing_due")}</p>;
  return (
    <ul className={styles.upcoming}>
      {items.map((a) => (
        <li key={a.id} className={styles.upcomingItem}>
          <Link to={`/assignments/${a.id}`}>{a.title}</Link>
          <span className={styles.muted}>
            {a.course_name} · {t("due")} {fmtDate(a.due_at, lang)}
            {a.submitted ? (
              <span className={styles.turnedIn}> · {t("turned_in")}</span>
            ) : (
              <span className={styles.notTurnedIn}> · {t("not_turned_in")}</span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function Profile() {
  const { user, refresh } = useAuth();
  const { t } = useSettings();
  const isStudent = user.role === "student";
  const isTeacher = user.role === "teacher";
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isStudent || isTeacher) api.get("/me/overview").then(setData).catch((e) => setError(e.message));
  }, [isStudent, isTeacher]);

  const uploadPhoto = async (file) => {
    if (!file) return;
    setError("");
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("photo", file);
      await api.upload("/me/photo", fd);
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const removePhoto = async () => {
    setBusy(true);
    try {
      await api.delete("/me/photo");
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <Link to="/" className={styles.back}>
        {user.role === "admin" ? t("back_to_admin") : t("all_courses")}
      </Link>

      <section className={styles.header}>
        <div className={styles.avatarWrap}>
          {user.avatar ? (
            <img className={styles.avatar} src={user.avatar} alt="" />
          ) : (
            <span className={styles.avatarInitials}>{initialsOf(user.name)}</span>
          )}
        </div>
        <div className={styles.identity}>
          <h1>{user.name}</h1>
          <p className={styles.sub}>{t(user.role)}</p>
          <div className={styles.photoBtns}>
            <label className={styles.smallBtn}>
              {user.avatar ? t("change_photo") : t("upload_photo")}
              <input
                type="file"
                accept="image/*"
                hidden
                disabled={busy}
                onChange={(e) => uploadPhoto(e.target.files[0])}
              />
            </label>
            {user.avatar && (
              <button className={styles.smallBtn} onClick={removePhoto} disabled={busy}>
                {t("remove_photo")}
              </button>
            )}
          </div>
        </div>
      </section>

      {error && <p className={styles.error}>{error}</p>}

      {(isStudent || isTeacher) && !data && <p>{t("loading")}</p>}

      {isStudent && data && (
        <>
          <section className={styles.card}>
            <h2>{t("upcoming")}</h2>
            <Upcoming items={data.upcoming} />
          </section>
          <section className={styles.card}>
            <h2>{t("my_grades")}</h2>
            <StudentGrades grades={data.grades} />
          </section>
        </>
      )}

      {isTeacher && data && (
        <section className={styles.card}>
          <h2>{t("my_grades")}</h2>
          <TeacherGrades courses={data.courses} />
        </section>
      )}

      <ChangePassword />
      <LogoutEverywhere />
    </div>
  );
}
