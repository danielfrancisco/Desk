import { useState, useEffect, useCallback } from "react";
import { api } from "../api.js";
import { useSettings } from "../settings.jsx";
import { pickGoogleDriveFile, downloadDriveFile } from "../googlePicker.js";
import { GoogleDriveLogo, OneDriveLogo, DropboxLogo } from "./CloudIcons.jsx";
import styles from "./CloudImport.module.css";

// Row of cloud-storage provider buttons. Clicking a connected Google Drive logo
// opens Google's visual file Picker; the picked file is downloaded in the browser
// and uploaded to the course, then handed back via onImported(file). OneDrive and
// Dropbox are shown but not wired up yet. Renders nothing if Drive isn't configured.
export default function CloudImport({ courseId, onImported, description, returnTo, kind }) {
  const { t } = useSettings();
  const [drive, setDrive] = useState(null); // { enabled, connected, email }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(
    () => api.get("/cloud/status").then((d) => setDrive(d.google)).catch(() => setDrive({ enabled: false })),
    []
  );
  useEffect(() => {
    refresh();
  }, [refresh]);

  if (!drive || !drive.enabled) return null;

  const connect = async () => {
    setError("");
    try {
      const back = returnTo || `${window.location.pathname}${window.location.search}`;
      const { url } = await api.get(`/cloud/google/connect?return=${encodeURIComponent(back)}`);
      window.location.href = url;
    } catch (err) {
      setError(err.message);
    }
  };

  const openDrive = async () => {
    setError("");
    setBusy(true);
    try {
      const cfg = await api.get("/cloud/google/picker-token");
      if (!cfg.api_key) {
        setError(t("drive_needs_api_key"));
        return;
      }
      const picked = await pickGoogleDriveFile({
        accessToken: cfg.access_token,
        apiKey: cfg.api_key,
        appId: cfg.app_id,
      });
      if (!picked) return;
      // Download in the browser with the Picker's token, then upload to Desk.
      const file = await downloadDriveFile({ accessToken: cfg.access_token, ...picked });
      const fd = new FormData();
      fd.append("file", file);
      fd.append("description", description || "Imported from Google Drive");
      if (kind) fd.append("kind", kind);
      const up = await api.upload(`/courses/${courseId}/files`, fd);
      onImported?.(up.file);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setError("");
    try {
      await api.post("/cloud/google/disconnect");
      await refresh();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className={styles.cloudBox}>
      <span className={styles.cloudLabel}>{t("import_from_cloud")}</span>
      <div className={styles.cloudBar}>
        <button
          type="button"
          className={styles.cloudBtn}
          data-connected={drive.connected || undefined}
          disabled={busy}
          onClick={drive.connected ? openDrive : connect}
          title={drive.connected ? (drive.email || "Google Drive") : t("connect_drive")}
        >
          <GoogleDriveLogo />
          {drive.connected && <span className={styles.cloudDot} aria-hidden="true" />}
        </button>
        <button type="button" className={styles.cloudBtn} disabled title={`OneDrive — ${t("coming_soon")}`}>
          <OneDriveLogo />
        </button>
        <button type="button" className={styles.cloudBtn} disabled title={`Dropbox — ${t("coming_soon")}`}>
          <DropboxLogo />
        </button>
        {drive.connected && (
          <button type="button" className={styles.cloudDisconnect} onClick={disconnect}>
            {t("disconnect")}
          </button>
        )}
      </div>
      {error && <p className={styles.error}>{error}</p>}
    </div>
  );
}
