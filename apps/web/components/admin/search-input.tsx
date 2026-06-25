"use client";

import { useState, useRef, useEffect } from "react";
import { Search } from "lucide-react";

/**
 * Debounced search input. Calls onSearch after delay (default 250ms)
 * of inactivity. Useful for filtering large lists without re-rendering on
 * every keystroke.
 */
export function SearchInput({
  value,
  onChange,
  onSearch,
  placeholder = "Search…",
  delay = 250,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  onSearch?: (v: string) => void;
  placeholder?: string;
  delay?: number;
  className?: string;
}) {
  const [local, setLocal] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // Sync local state when parent resets/updates value externally.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocal(value);
  }, [value]);

  function handleChange(v: string) {
    setLocal(v);
    onChange(v);
    if (onSearch) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => onSearch(v), delay);
    }
  }

  return (
    <div className={`relative ${className ?? ""}`}>
      <Search
        size={14}
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
      />
      <input
        type="search"
        value={local}
        onChange={(e) => handleChange(e.target.value)}
        placeholder={placeholder}
        className="h-9 w-full rounded-md border border-slate-700 bg-slate-800 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-slate-500 focus:outline-none focus:ring-1 focus:ring-slate-500"
      />
    </div>
  );
}