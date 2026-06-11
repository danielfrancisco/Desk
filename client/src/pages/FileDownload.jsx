import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { downloadFile } from "../api.js";
import { useT } from "../settings.jsx";

// Target for /files/:id links produced by the AI assistant — triggers an
// authenticated download then lets the user go back.
export default function FileDownload() {
  const { fileId } = useParams();
  const t = useT();
  const [status, setStatus] = useState("downloading");

  useEffect(() => {
    downloadFile(fileId)
      .then(() => setStatus("download_started"))
      .catch(() => setStatus("download_failed"));
  }, [fileId]);

  return (
    <div>
      <p>{t(status)}</p>
      <Link to="/">{t("back_dashboard")}</Link>
    </div>
  );
}
