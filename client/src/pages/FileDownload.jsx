import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { downloadFile, getToken } from "../api.js";
import { useT } from "../settings.jsx";

// Target for /files/:id links (and the assistant's navigate-to-file). PDFs and
// images preview inline; every other type downloads (authenticated).
export default function FileDownload() {
  const { fileId } = useParams();
  const t = useT();
  const [status, setStatus] = useState("loading");
  const [preview, setPreview] = useState(null); // { url, type }

  useEffect(() => {
    let objectUrl = null;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/files/${fileId}/raw`, {
          headers: { Authorization: `Bearer ${getToken()}` },
        });
        if (!res.ok) throw new Error("not ok");
        const blob = await res.blob();
        if (cancelled) return;
        const type = blob.type || "";
        if (type === "application/pdf" || type.startsWith("image/")) {
          objectUrl = URL.createObjectURL(blob);
          setPreview({ url: objectUrl, type });
          setStatus("ready");
        } else {
          await downloadFile(fileId);
          setStatus("download_started");
        }
      } catch {
        if (!cancelled) setStatus("download_failed");
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [fileId]);

  return (
    <div>
      {status === "loading" && <p>{t("loading")}</p>}
      {status === "download_started" && <p>{t("download_started")}</p>}
      {status === "download_failed" && <p>{t("download_failed")}</p>}
      {preview && (
        <div>
          <p>
            <button onClick={() => downloadFile(fileId)}>{t("download_file")}</button>
          </p>
          {preview.type.startsWith("image/") ? (
            <img src={preview.url} alt="" style={{ maxWidth: "100%" }} />
          ) : (
            <iframe
              src={preview.url}
              title="preview"
              style={{ width: "100%", height: "80vh", border: "none" }}
            />
          )}
        </div>
      )}
      <p>
        <Link to="/">{t("back_dashboard")}</Link>
      </p>
    </div>
  );
}
