export const PREFLIGHT_MIN_CONFIDENCE = 10;

// Kept as data rather than one giant regular expression so real-world wording
// can be added safely and reviewed by intent/section. All phrases are matched
// after case, punctuation and accents have been normalized.
const INTENT_PHRASES = {
  read: [
    "any",
    "anything",
    "what",
    "which",
    "who",
    "when",
    "where",
    "how many",
    "show",
    "list",
    "check",
    "find",
    "see",
    "view",
    "open",
    "tell me",
    "do i",
    "are there",
    "is there",
    "have i",
    "information",
    "info",
    "details",
    "status",
    "overview",
    "pending",
    "upcoming",
    "next",
    "latest",
    "recent",
    "available",
    "missing",
    "overdue",
    "due",
    "my",
    "hay",
    "que",
    "cual",
    "quien",
    "cuando",
    "donde",
    "cuantos",
    "muestra",
    "mostrar",
    "lista",
    "listar",
    "revisa",
    "revisar",
    "busca",
    "buscar",
    "ver",
    "abre",
    "abrir",
    "dime",
    "tengo",
    "informacion",
    "detalles",
    "estado",
    "resumen",
    "pendiente",
    "proximo",
    "ultimo",
    "reciente",
    "disponible",
    "faltante",
    "vencido",
    "mis",
  ],
  write: [
    "create",
    "make",
    "add",
    "upload",
    "attach",
    "submit",
    "turn in",
    "edit",
    "update",
    "rename",
    "change",
    "delete",
    "remove",
    "post",
    "publish",
    "unpublish",
    "reopen",
    "schedule",
    "invite",
    "enroll",
    "join",
    "download",
    "write",
    "draft",
    "compose",
    "send",
    "can you grade",
    "could you grade",
    "would you grade",
    "please grade",
    "grade this",
    "grade the",
    "crear",
    "hacer",
    "agregar",
    "anadir",
    "subir",
    "adjuntar",
    "entregar",
    "editar",
    "actualizar",
    "renombrar",
    "cambiar",
    "eliminar",
    "borrar",
    "publicar",
    "programar",
    "invitar",
    "inscribir",
    "unir",
    "descargar",
    "escribir",
    "redactar",
    "enviar",
    "calificar",
  ],
  multiCourse: [
    "all courses",
    "every course",
    "across courses",
    "compare",
    "both courses",
    "todos los cursos",
    "cada curso",
    "comparar",
    "ambos cursos",
  ],
  currentCourse: [
    "this course",
    "this class",
    "current course",
    "current class",
    "este curso",
    "esta clase",
    "curso actual",
    "clase actual",
    "aqui",
  ],
};

const SECTION_PHRASES = {
  content: [
    "class content",
    "course content",
    "class material",
    "class materials",
    "course material",
    "course materials",
    "slide",
    "slides",
    "slide deck",
    "presentation",
    "presentations",
    "lecture",
    "lectures",
    "contenido de clase",
    "contenido del curso",
    "material de clase",
    "materiales de clase",
    "material del curso",
    "materiales del curso",
    "diapositiva",
    "diapositivas",
    "presentacion",
    "presentaciones",
  ],
  assignments: [
    "assignment",
    "assignments",
    "homework",
    "test",
    "tests",
    "quiz",
    "quizzes",
    "exam",
    "exams",
    "deadline",
    "deadlines",
    "due date",
    "due dates",
    "grade",
    "grades",
    "coursework",
    "activity",
    "activities",
    "task",
    "tasks",
    "to do",
    "tarea",
    "tareas",
    "trabajo",
    "trabajos",
    "deber",
    "deberes",
    "examen",
    "examenes",
    "prueba",
    "pruebas",
    "cuestionario",
    "cuestionarios",
    "fecha de entrega",
    "fechas de entrega",
    "calificacion",
    "calificaciones",
    "nota",
    "notas",
    "actividad",
    "actividades",
  ],
  files: [
    "file",
    "files",
    "document",
    "documents",
    "doc",
    "docs",
    "folder",
    "folders",
    "handout",
    "handouts",
    "worksheet",
    "worksheets",
    "syllabus",
    "attachment",
    "attachments",
    "archivo",
    "archivos",
    "documento",
    "documentos",
    "carpeta",
    "carpetas",
    "guia",
    "guias",
    "hoja de trabajo",
    "hojas de trabajo",
    "programa",
    "adjunto",
    "adjuntos",
  ],
  announcements: [
    "announcement",
    "announcements",
    "notice",
    "notices",
    "class update",
    "class updates",
    "meeting",
    "meetings",
    "video call",
    "video calls",
    "class call",
    "class calls",
    "anuncio",
    "anuncios",
    "aviso",
    "avisos",
    "novedad",
    "novedades",
    "reunion",
    "reuniones",
    "videollamada",
    "videollamadas",
  ],
  people: [
    "teacher",
    "professor",
    "instructor",
    "student",
    "students",
    "classmate",
    "classmates",
    "roster",
    "people",
    "member",
    "members",
    "enrolled",
    "profesor",
    "profesora",
    "docente",
    "maestro",
    "maestra",
    "estudiante",
    "estudiantes",
    "alumno",
    "alumnos",
    "companero",
    "companeros",
    "persona",
    "personas",
    "integrante",
    "integrantes",
    "inscrito",
    "inscritos",
  ],
};

const IMPLICIT_SECTION_PHRASES = {
  assignments: [
    "pending",
    "overdue",
    "missing work",
    "anything due",
    "something due",
    "pendiente",
    "pendientes",
    "atrasado",
    "atrasados",
    "atrasada",
    "atrasadas",
    "vencido",
    "vencidos",
    "vencida",
    "vencidas",
    "algo por entregar",
  ],
};

const COURSE_TOKEN_STOPWORDS = new Set([
  "advanced",
  "basic",
  "class",
  "course",
  "fundamentals",
  "intro",
  "introduction",
  "laboratory",
  "level",
  "section",
  "the",
  "and",
  "curso",
  "clase",
  "fundamentos",
  "introduccion",
  "laboratorio",
  "nivel",
  "seccion",
]);

const preflightStats = new Map();

const normalize = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");

const containsPhrase = (text, phrase) =>
  Boolean(phrase) && ` ${text} `.includes(` ${phrase} `);

const matchingPhrases = (text, phrases) =>
  phrases.filter((phrase) => containsPhrase(text, phrase));

function editDistance(left, right) {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    let diagonal = previous[0];
    previous[0] = leftIndex;
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const above = previous[rightIndex];
      previous[rightIndex] = Math.min(
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + 1,
        diagonal + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1)
      );
      diagonal = above;
    }
  }
  return previous[right.length];
}

function courseAliases(name) {
  const full = normalize(name);
  const tokens = full
    .split(" ")
    .filter(
      (token) =>
        token.length >= 4 &&
        !/^\d+$/.test(token) &&
        !COURSE_TOKEN_STOPWORDS.has(token)
    );
  return {
    full,
    simplified: tokens.join(" "),
    subject: tokens.at(-1) || "",
  };
}

function resemblesSingleWordAlias(text, alias) {
  if (alias.includes(" ") || alias.length < 4) return false;
  const allowedDistance = alias.length >= 7 ? 2 : 1;
  return text
    .split(" ")
    .some(
      (token) =>
        Math.abs(token.length - alias.length) <= allowedDistance &&
        editDistance(token, alias) <= allowedDistance
    );
}

function sectionEvidence(text) {
  const explicit = Object.entries(SECTION_PHRASES)
    .map(([section, phrases]) => ({
      section,
      matches: matchingPhrases(text, phrases),
      source: "explicit",
      score: 4,
    }))
    .filter((item) => item.matches.length > 0);
  if (explicit.length > 0) return explicit;
  return Object.entries(IMPLICIT_SECTION_PHRASES)
    .map(([section, phrases]) => ({
      section,
      matches: matchingPhrases(text, phrases),
      source: "inferred",
      score: 4,
    }))
    .filter((item) => item.matches.length > 0);
}

function courseIdFromPath(pathname) {
  const match = String(pathname || "").match(/^\/courses\/(\d+)(?:\/|$)/);
  return match ? Number(match[1]) : null;
}

function bestCourseTextMatch(text, course) {
  const aliases = courseAliases(course.name);
  if (containsPhrase(text, aliases.full)) return { course, method: "full_name", score: 5 };
  if (
    containsPhrase(text, aliases.simplified) ||
    containsPhrase(text, aliases.subject)
  ) {
    return { course, method: "alias", score: 4 };
  }
  if (resemblesSingleWordAlias(text, aliases.subject)) {
    return { course, method: "fuzzy_alias", score: 3 };
  }
  return null;
}

function resolveCourse(text, courses, pathname) {
  const matches = courses.map((course) => bestCourseTextMatch(text, course)).filter(Boolean);
  if (matches.length > 0) {
    const bestScore = Math.max(...matches.map((match) => match.score));
    const best = matches.filter((match) => match.score === bestScore);
    if (best.length !== 1) return { reason: "ambiguous_course" };

    const currentId = courseIdFromPath(pathname);
    if (
      currentId &&
      Number(best[0].course.id) !== currentId &&
      matchingPhrases(text, INTENT_PHRASES.currentCourse).length > 0
    ) {
      return { reason: "conflicting_course_context" };
    }
    return best[0];
  }

  const currentId = courseIdFromPath(pathname);
  const current = courses.find((course) => Number(course.id) === currentId);
  if (current) return { course: current, method: "current_page", score: 4 };
  if (courses.length === 1) return { course: courses[0], method: "only_course", score: 4 };
  return { reason: "course_not_resolved" };
}

function toolForSection(section, text, courseId) {
  if (section === "assignments") {
    const upcoming =
      matchingPhrases(text, [
        "upcoming",
        "next",
        "future",
        "deadline",
        "due",
        "proximo",
        "futuro",
        "fecha de entrega",
        "vence",
      ]).length > 0;
    return {
      tool: "list_assignments",
      input: { course_id: courseId, ...(upcoming ? { upcoming_only: true } : {}) },
    };
  }
  if (section === "files" || section === "content") {
    return {
      tool: "search_files",
      input: {
        query: "",
        course_id: courseId,
        kind: section === "content" ? "material" : "file",
      },
    };
  }
  if (section === "announcements") {
    const meetings =
      matchingPhrases(text, [
        "meeting",
        "meetings",
        "video call",
        "video calls",
        "class call",
        "class calls",
        "reunion",
        "reuniones",
        "videollamada",
        "videollamadas",
      ]).length > 0;
    const upcoming =
      matchingPhrases(text, ["upcoming", "next", "future", "proximo", "futuro"]).length > 0;
    return meetings
      ? {
          tool: "list_meetings",
          input: { course_id: courseId, ...(upcoming ? { upcoming_only: true } : {}) },
        }
      : { tool: "list_announcements", input: { course_id: courseId } };
  }
  return { tool: "list_course_people", input: { course_id: courseId } };
}

function inspectIntent(rawText) {
  const text = normalize(rawText);
  if (!text) return { eligible: false, reason: "empty_message", confidence: 0 };
  if (matchingPhrases(text, INTENT_PHRASES.write).length > 0) {
    return { eligible: false, reason: "write_intent", confidence: 0 };
  }
  if (matchingPhrases(text, INTENT_PHRASES.multiCourse).length > 0) {
    return { eligible: false, reason: "multi_course", confidence: 0 };
  }

  const readMatches = matchingPhrases(text, INTENT_PHRASES.read);
  const hasQuestion = String(rawText).includes("?");
  if (!hasQuestion && readMatches.length === 0) {
    return { eligible: false, reason: "not_read_request", confidence: 0 };
  }

  const sections = sectionEvidence(text);
  if (sections.length === 0) {
    return {
      eligible: false,
      reason: "no_section",
      confidence: (hasQuestion ? 1 : 0) + (readMatches.length ? 2 : 0),
    };
  }
  if (sections.length > 1) {
    return {
      eligible: false,
      reason: "multiple_sections",
      confidence: (hasQuestion ? 1 : 0) + (readMatches.length ? 2 : 0),
    };
  }

  return {
    eligible: true,
    text,
    section: sections[0].section,
    sectionSource: sections[0].source,
    confidence: (hasQuestion ? 1 : 0) + (readMatches.length ? 2 : 0) + sections[0].score,
  };
}

// Returns a reason and confidence even for misses. Omitting `courses` performs
// only the cheap intent/section pass, allowing the server to avoid a database
// lookup for ordinary chat and write requests.
export function classifyCourseSectionPreflight({
  text: rawText,
  courses,
  pathname = "",
}) {
  const intent = inspectIntent(rawText);
  if (!intent.eligible) {
    return {
      matched: false,
      reason: intent.reason,
      confidence: intent.confidence,
    };
  }
  if (courses === undefined) {
    return {
      matched: false,
      reason: "needs_courses",
      needsCourses: true,
      confidence: intent.confidence,
      section: intent.section,
    };
  }
  if (!Array.isArray(courses) || courses.length === 0) {
    return {
      matched: false,
      reason: "no_courses",
      confidence: intent.confidence,
      section: intent.section,
    };
  }

  const resolution = resolveCourse(intent.text, courses, pathname);
  if (!resolution.course) {
    return {
      matched: false,
      reason: resolution.reason,
      confidence: intent.confidence,
      section: intent.section,
    };
  }

  const confidence = intent.confidence + resolution.score;
  if (confidence < PREFLIGHT_MIN_CONFIDENCE) {
    return {
      matched: false,
      reason: "low_confidence",
      confidence,
      section: intent.section,
      courseMatch: resolution.method,
    };
  }

  const courseId = Number(resolution.course.id);
  const plannedTool = toolForSection(intent.section, intent.text, courseId);
  return {
    matched: true,
    reason: "matched",
    confidence,
    section: intent.section,
    sectionSource: intent.sectionSource,
    courseMatch: resolution.method,
    plan: {
      course: { id: courseId, name: resolution.course.name },
      section: intent.section,
      navigation: { target: "course", id: courseId, section: intent.section },
      ...plannedTool,
    },
  };
}

export function isCourseSectionInfoRequest(rawText) {
  return classifyCourseSectionPreflight({ text: rawText }).needsCourses === true;
}

export function planCourseSectionPreflight({ text, courses = [], pathname = "" }) {
  return classifyCourseSectionPreflight({ text, courses, pathname }).plan || null;
}

// Aggregate only: no message text, names, ids, tool inputs, or user data are
// retained. Counters are scoped per organization and reset on server restart.
export function recordPreflightOutcome(organizationId, outcome) {
  const key = String(organizationId ?? "unknown");
  const stats = preflightStats.get(key) || {
    total: 0,
    matched: 0,
    rejected: 0,
    reasons: {},
    sections: {},
  };
  stats.total += 1;
  if (outcome.matched) {
    stats.matched += 1;
    const section = outcome.section || "unknown";
    stats.sections[section] = (stats.sections[section] || 0) + 1;
  } else {
    stats.rejected += 1;
    const reason = outcome.reason || "unknown";
    stats.reasons[reason] = (stats.reasons[reason] || 0) + 1;
  }
  preflightStats.set(key, stats);
}

export function getPreflightStats(organizationId) {
  const stats = preflightStats.get(String(organizationId ?? "unknown")) || {
    total: 0,
    matched: 0,
    rejected: 0,
    reasons: {},
    sections: {},
  };
  return {
    ...stats,
    match_rate: stats.total ? Number((stats.matched / stats.total).toFixed(4)) : 0,
    reasons: { ...stats.reasons },
    sections: { ...stats.sections },
    resets_on_restart: true,
  };
}
