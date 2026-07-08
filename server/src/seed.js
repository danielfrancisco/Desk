import bcrypt from "bcryptjs";
import { query } from "./db.js";

const inDays = (n, hour = 23, minute = 59) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
};

export async function seedIfEmpty() {
  const { rows } = await query("SELECT count(*)::int AS n FROM users");
  if (rows[0].n > 0) return;

  console.log("Seeding demo data...");
  const hash = await bcrypt.hash("password123", 10);

  // All demo accounts live in one demo organization (tenant). Students can
  // self-register into it with the DEMOSCHOOL code. The org comes with a
  // long-lived subscription so the seeded experience never hits the paywall.
  const org = (
    await query(
      `INSERT INTO organizations (name, join_code, subscription_status, subscription_ends_at)
       VALUES ('Demo School', 'DEMOSCHOOL', 'active', now() + interval '10 years') RETURNING id`
    )
  ).rows[0];

  const teacher = (
    await query(
      `INSERT INTO users (name, email, password_hash, role, organization_id)
       VALUES ('Tessa Teacher', 'teacher@demo.test', $1, 'teacher', $2) RETURNING id`,
      [hash, org.id]
    )
  ).rows[0];
  const student = (
    await query(
      `INSERT INTO users (name, email, password_hash, role, organization_id)
       VALUES ('Sam Student', 'student@demo.test', $1, 'student', $2) RETURNING id`,
      [hash, org.id]
    )
  ).rows[0];
  await query(
    `INSERT INTO users (name, email, password_hash, role, organization_id)
     VALUES ('Ada Admin', 'admin@demo.test', $1, 'admin', $2)`,
    [hash, org.id]
  );

  const course = (
    await query(
      `INSERT INTO courses (name, description, code, teacher_id, organization_id)
       VALUES ('Biology 101', 'Introduction to cell biology and genetics.', 'BIO101AA', $1, $2)
       RETURNING id`,
      [teacher.id, org.id]
    )
  ).rows[0];

  await query("INSERT INTO enrollments (course_id, user_id) VALUES ($1, $2)", [
    course.id,
    student.id,
  ]);

  await query(
    `INSERT INTO assignments (course_id, title, instructions, type, points, due_at) VALUES
     ($1, 'Cell membrane essay', 'Write 500 words on the structure and function of the cell membrane.', 'homework', 100, $2),
     ($1, 'Chapter 3 quiz', 'Covers mitosis and meiosis. 20 questions, open book.', 'test', 50, $3),
     ($1, 'Lab: microscope basics', 'In-class activity. Bring your lab notebook.', 'activity', 20, $4)`,
    [course.id, inDays(7), inDays(14), inDays(3)]
  );

  await query(
    `INSERT INTO announcements (course_id, author_id, title, body) VALUES
     ($1, $2, 'Welcome to Biology 101', 'Syllabus and weekly schedule are in the files tab. Office hours Tuesdays 3-5pm.')`,
    [course.id, teacher.id]
  );

  console.log(
    "Demo data ready: teacher@demo.test / student@demo.test / admin@demo.test (password123)"
  );
}
