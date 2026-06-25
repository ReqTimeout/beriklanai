"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

interface SwitchProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "size"> {
  size?: "sm" | "default";
}

export function Switch({ className, size = "default", disabled, checked, onChange, ...props }: SwitchProps) {
  return (
    <label
      className={cn(
        "relative inline-flex items-center cursor-pointer",
        disabled && "cursor-not-allowed opacity-50",
        className,
      )}
    >
      <input
        type="checkbox"
        className="sr-only peer"
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        {...props}
      />
      <div
        className={cn(
          "rounded-full bg-muted-foreground/30 transition-colors peer-checked:bg-success dark:peer-checked:bg-success/40",
          "peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2",
          "after:content-[''] after:absolute after:rounded-full after:bg-white after:transition-all",
          size === "sm" && "h-4 w-7 after:h-3 after:w-3 after:top-0.5 after:left-0.5 peer-checked:after:translate-x-3",
          size === "default" && "h-5 w-9 after:h-4 after:w-4 after:top-0.5 after:left-0.5 peer-checked:after:translate-x-4",
        )}
      />
    </label>
  );
}
