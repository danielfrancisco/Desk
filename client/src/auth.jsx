import { createContext, useContext, useEffect, useState } from "react";
import { api, getToken, setToken, clearToken } from "./api.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(Boolean(getToken()));

  useEffect(() => {
    if (!getToken()) return;
    api
      .get("/auth/me")
      .then((d) => setUser(d.user))
      .catch(() => clearToken())
      .finally(() => setLoading(false));
  }, []);

  const login = async (email, password) => {
    const d = await api.post("/auth/login", { email, password });
    setToken(d.token);
    setUser(d.user);
  };

  const register = async (payload) => {
    const d = await api.post("/auth/register", payload);
    setToken(d.token);
    setUser(d.user);
  };

  // Completing a reset returns a fresh session, so log the user straight in.
  const resetPassword = async (token, password) => {
    const d = await api.post("/auth/reset", { token, password });
    setToken(d.token);
    setUser(d.user);
  };

  const logout = () => {
    clearToken();
    setUser(null);
  };

  // Re-reads the account from the server (e.g. after subscribing).
  const refresh = () => api.get("/auth/me").then((d) => setUser(d.user));

  return (
    <AuthContext.Provider value={{ user, loading, login, register, resetPassword, logout, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
