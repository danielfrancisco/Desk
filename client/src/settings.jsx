import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { api } from "./api.js";
import { useAuth } from "./auth.jsx";
import { dict, detectLanguage } from "./i18n.js";

const STORAGE_KEY = "desk_settings";
const DEFAULTS = { language: detectLanguage() };

const loadLocal = () => {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") };
  } catch {
    return { ...DEFAULTS };
  }
};

const SettingsContext = createContext(null);

export function SettingsProvider({ children }) {
  const { user } = useAuth();
  const [settings, setSettings] = useState(loadLocal);
  // Deployment-wide branding set by admins: { theme_color, icon }.
  const [branding, setBranding] = useState({ theme_color: null, icon: null });

  const refreshBranding = () =>
    api.get("/branding").then(setBranding).catch(() => {});

  useEffect(() => {
    refreshBranding();
  }, []);

  // Language saved on the account follows the user across devices.
  useEffect(() => {
    if (user?.settings?.language) {
      setSettings((s) => ({ ...s, language: user.settings.language }));
    }
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The brand color only drives bars and buttons (--brand); text keeps --primary.
  useEffect(() => {
    const root = document.documentElement;
    if (branding.theme_color) root.style.setProperty("--brand", branding.theme_color);
    else root.style.removeProperty("--brand");

    let link = document.querySelector("link[rel='icon']");
    if (branding.icon) {
      if (!link) {
        link = document.createElement("link");
        link.rel = "icon";
        document.head.appendChild(link);
      }
      link.href = branding.icon;
    } else if (link) {
      link.remove();
    }
  }, [branding]);

  useEffect(() => {
    document.documentElement.lang = settings.language;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  }, [settings]);

  const value = useMemo(() => {
    const lang = dict[settings.language] ? settings.language : "en";
    const t = (key, vars) => {
      let s = dict[lang][key] ?? dict.en[key] ?? key;
      if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
      return s;
    };
    const update = (patch) => {
      setSettings((s) => ({ ...s, ...patch }));
      if (user) api.patch("/auth/settings", patch).catch(() => {});
    };
    return { settings, update, t, lang, branding, refreshBranding };
  }, [settings, user, branding]);

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export const useSettings = () => useContext(SettingsContext);
export const useT = () => useContext(SettingsContext).t;
