import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api.js";
import { useSettings } from "../settings.jsx";
import { fmtDate } from "../i18n.js";

// Target for /meetings/:id links (and the assistant's "join the latest meeting").
// Auto-attempts to open the external meeting link and offers a Join fallback.
export default function MeetingJoin() {
  const { meetingId } = useParams();
  const { t, lang } = useSettings();
  const [meeting, setMeeting] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get(`/meetings/${meetingId}`)
      .then((d) => {
        setMeeting(d.meeting);
        if (d.meeting?.join_url) {
          window.open(d.meeting.join_url, "_blank", "noopener,noreferrer");
        }
      })
      .catch((e) => setError(e.message));
  }, [meetingId]);

  if (error) return <p>{error}</p>;
  if (!meeting) return <p>{t("loading")}</p>;

  return (
    <div>
      <h1>{meeting.title}</h1>
      {meeting.scheduled_at && (
        <p>
          {t("meeting_when")} {fmtDate(meeting.scheduled_at, lang)}
        </p>
      )}
      <p>
        {t("meeting_host")}: {meeting.host_name}
      </p>
      <p>
        <button onClick={() => window.open(meeting.join_url, "_blank", "noopener,noreferrer")}>
          {t("join_meeting")}
        </button>
      </p>
      <Link to={`/courses/${meeting.course_id}`}>{t("back_to_course")}</Link>
    </div>
  );
}
