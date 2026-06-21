// Loads Google's JS API and opens the visual Drive file Picker. The Picker shows
// the user's whole Drive (rendered by Google using the user's own session), but
// with the drive.file scope the app only gains access to the file the user picks.

let pickerReady = null;

function loadPickerApi() {
  if (pickerReady) return pickerReady;
  pickerReady = new Promise((resolve, reject) => {
    const start = () => window.gapi.load("picker", { callback: resolve });
    if (window.gapi) return start();
    const script = document.createElement("script");
    script.src = "https://apis.google.com/js/api.js";
    script.onload = start;
    script.onerror = () => reject(new Error("Could not load the Google Picker"));
    document.body.appendChild(script);
  });
  return pickerReady;
}

// Opens the Picker and resolves with the picked file { id, name, mimeType }
// (or null if cancelled).
export async function pickGoogleDriveFile({ accessToken, apiKey, appId }) {
  await loadPickerApi();
  const { google } = window;
  return new Promise((resolve) => {
    const view = new google.picker.DocsView(google.picker.ViewId.DOCS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(false);

    const builder = new google.picker.PickerBuilder()
      .addView(view)
      .setOAuthToken(accessToken)
      .setCallback((data) => {
        const action = data[google.picker.Response.ACTION];
        if (action === google.picker.Action.PICKED) {
          const doc = data[google.picker.Response.DOCUMENTS][0];
          resolve({
            id: doc[google.picker.Document.ID],
            name: doc[google.picker.Document.NAME],
            mimeType: doc[google.picker.Document.MIME_TYPE],
          });
        } else if (action === google.picker.Action.CANCEL) {
          resolve(null);
        }
      });

    if (apiKey) builder.setDeveloperKey(apiKey);
    if (appId) builder.setAppId(appId);
    builder.build().setVisible(true);
  });
}

// Google-native docs aren't directly downloadable — they're exported to an Office
// format. Everything else (images, PDFs, …) downloads as-is.
const GOOGLE_EXPORTS = {
  "application/vnd.google-apps.document": {
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ext: ".docx",
  },
  "application/vnd.google-apps.spreadsheet": {
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ext: ".xlsx",
  },
  "application/vnd.google-apps.presentation": {
    mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ext: ".pptx",
  },
  "application/vnd.google-apps.drawing": { mime: "application/pdf", ext: ".pdf" },
};

// Downloads a picked Drive file's bytes in the browser, using the same token the
// Picker authorized (which has drive.file access to it). Returns a File ready to
// upload to Desk via the normal file-upload endpoint.
export async function downloadDriveFile({ accessToken, id, name, mimeType }) {
  const FILES = "https://www.googleapis.com/drive/v3/files";
  let url;
  let outMime;
  let outName = name || "drive-file";
  if (mimeType?.startsWith("application/vnd.google-apps")) {
    const exp = GOOGLE_EXPORTS[mimeType] || { mime: "application/pdf", ext: ".pdf" };
    url = `${FILES}/${encodeURIComponent(id)}/export?mimeType=${encodeURIComponent(exp.mime)}`;
    outMime = exp.mime;
    if (!outName.toLowerCase().endsWith(exp.ext)) outName += exp.ext;
  } else {
    url = `${FILES}/${encodeURIComponent(id)}?alt=media`;
    outMime = mimeType || "application/octet-stream";
  }
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error("Could not download the file from Google Drive");
  const blob = await res.blob();
  return new File([blob], outName, { type: outMime });
}
