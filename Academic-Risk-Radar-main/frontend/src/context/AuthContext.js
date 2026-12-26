import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const qc = useQueryClient();

  useEffect(() => {
    const load = async () => {
      try {
        setUser((await api.get("/auth/me")).data);
      } catch {
        try {
          setUser((await api.post("/auth/refresh")).data);
        } catch {
          setUser(null);
        }
      } finally {
        setLoading(false);
      }
    };
    load();
    const onExpire = () => setUser(null);
    window.addEventListener("auth:expired", onExpire);
    return () => window.removeEventListener("auth:expired", onExpire);
  }, []);

  const login = async (email, password) => {
    const { data } = await api.post("/auth/login", { email, password });
    qc.clear();
    setUser(data);
    return data;
  };
  const logout = useCallback(async () => {
    await api.post("/auth/logout").catch(() => {});
    qc.clear();
    setUser(null);
  }, [qc]);

  return <AuthCtx.Provider value={{ user, setUser, loading, login, logout }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);

export function useOptions() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ["options", user?.id], queryFn: async () => (await api.get("/options")).data, enabled: !!user, staleTime: 120000 });
  return q.data || { departments: [], courses: [], semesters: [], sections: [], mentors: [], students: [], assessments: [], assignments: [], academic_years: [] };
}

export function useDebounce(value, delay = 350) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return v;
}
