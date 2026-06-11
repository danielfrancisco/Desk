import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { downloadFile } from "../api.js";

// Target for /files/:id links produced by the AI assistant — triggers an
// authenticated download then lets the user go back.
export default function FileDownload() {
  const { fileId } = useParams();
  const [status, setStatus] = useState("Downloading…");

  useEffect(() => {
    downloadFile(fileId)
      .then(() => setStatus("Download started."))
      .catch(() => setStatus("Could not download this file (it may not exist or you may not have access)."));
  }, [fileId]);

  return (
    <div>
      <p>{status}</p>
      <Link to="/">← Back to dashboard</Link>
    </div>
  );
}
