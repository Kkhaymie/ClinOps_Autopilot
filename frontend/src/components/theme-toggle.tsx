"use client";
import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const saved = localStorage.getItem("clinops.theme");
      const value = saved ? saved === "dark" : media.matches;
      document.documentElement.dataset.theme = value ? "dark" : "light";
      setDark(value);
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={dark ? "Use light theme" : "Use dark theme"}
      title={dark ? "Use light theme" : "Use dark theme"}
      onClick={() => {
        const value = !dark;
        setDark(value);
        localStorage.setItem("clinops.theme", value ? "dark" : "light");
        document.documentElement.dataset.theme = value ? "dark" : "light";
      }}
    >
      {dark ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}
