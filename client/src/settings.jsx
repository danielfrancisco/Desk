import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "./api.js";
import { useAuth } from "./auth.jsx";
import { dict, detectLanguage } from "./i18n.js";

const STORAGE_KEY = "desk_settings";
const DEFAULTS = { language: detectLanguage() };

// Admin-selectable typography (stored as keys in app_settings, mapped here).
export const FONT_STACKS = {
  serif: 'Georgia, "Times New Roman", serif',
  rounded: '"Trebuchet MS", Verdana, sans-serif',
  typewriter: '"Courier New", Courier, monospace',
};
export const FONT_SIZES = { compact: "14px", large: "18px" };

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
  const [searchParams] = useSearchParams();
  const inviteToken = searchParams.get("invite");
  const orgCode = searchParams.get("org");
  const [settings, setSettings] = useState(loadLocal);
  // Deployment-wide branding set by admins.
  const [branding, setBranding] = useState({
    theme_color: null,
    icon: null,
    font_family: null,
    font_size: null,
    price_usd: null,
  });

  const refreshBranding = () => {
    // Signed-in users get their own org's branding. A signed-out visitor who
    // arrives via an invite link (or an org sign-up link) gets THAT org's
    // branding, so the create-account page wears the school's logo, colors and
    // fonts — otherwise the plain Desk defaults.
    const q =
      !user && inviteToken
        ? `?invite=${encodeURIComponent(inviteToken)}`
        : !user && orgCode
          ? `?join=${encodeURIComponent(orgCode)}`
          : "";
    return api.get(`/branding${q}`).then(setBranding).catch(() => {});
  };

  // Branding is per-organization, so re-fetch whenever the signed-in user
  // changes (login/logout switches which org's branding applies) or the
  // logged-out sign-up context (invite / org code in the URL) changes.
  useEffect(() => {
    refreshBranding();
  }, [user?.id, inviteToken, orgCode]); // eslint-disable-line react-hooks/exhaustive-deps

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

    const stack = FONT_STACKS[branding.font_family];
    if (stack) root.style.setProperty("--font-family", stack);
    else root.style.removeProperty("--font-family");

    const size = FONT_SIZES[branding.font_size];
    if (size) root.style.setProperty("--font-size", size);
    else root.style.removeProperty("--font-size");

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
    const price = branding.price_usd != null ? `$${branding.price_usd}` : "";
    return { settings, update, t, lang, branding, refreshBranding, price };
  }, [settings, user, branding]);

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export const useSettings = () => useContext(SettingsContext);
export const useT = () => useContext(SettingsContext).t;
