"use client";

import { motion, type MotionProps } from "framer-motion";
import type { ReactNode } from "react";

/* ─── Page enter animation ─────────────────────────────────────── */
export const pageTransition: MotionProps = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.25, ease: "easeOut" },
};

/* ─── Card hover animation ─────────────────────────────────────── */
export const cardHover: MotionProps = {
  whileHover: { scale: 1.012, boxShadow: "0 8px 30px rgba(0,0,0,0.08)" },
  transition: { type: "spring", stiffness: 400, damping: 25 },
};

/* ─── Button click animation ───────────────────────────────────── */
export const buttonTap: MotionProps = {
  whileTap: { scale: 0.96 },
  transition: { type: "spring", stiffness: 500, damping: 30 },
};

/* ─── Stagger children (for lists) ────────────────────────────── */
export const staggerContainer: MotionProps = {
  animate: { transition: { staggerChildren: 0.06 } },
};

export const staggerItem: MotionProps = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.2, ease: "easeOut" },
};

/* ─── Fade in up ───────────────────────────────────────────────── */
export const fadeInUp: MotionProps = {
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.3, ease: "easeOut" },
};

/* ─── Scale in (for modals/toasts) ────────────────────────────── */
export const scaleIn: MotionProps = {
  initial: { opacity: 0, scale: 0.95 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: 0.95 },
  transition: { duration: 0.15, ease: "easeOut" },
};

/* ─── Slide in from right (for drawers) ───────────────────────── */
export const slideInRight: MotionProps = {
  initial: { x: "100%", opacity: 0 },
  animate: { x: 0, opacity: 1 },
  exit: { x: "100%", opacity: 0 },
  transition: { type: "spring", stiffness: 300, damping: 30 },
};

/* ─── Success pulse ────────────────────────────────────────────── */
export const successPulse: MotionProps = {
  animate: {
    scale: [1, 1.15, 1],
    transition: { duration: 0.4, ease: "easeInOut" },
  },
};

/* ─── Shake (for errors) ──────────────────────────────────────── */
export const shakeAnimation = {
  x: [0, -4, 4, -4, 4, 0],
  transition: { duration: 0.3 },
};

/* ─── Wrapper components ───────────────────────────────────────── */

export function MotionCard({
  children,
  className,
  ...props
}: {
  children: ReactNode;
  className?: string;
} & MotionProps) {
  return (
    <motion.div
      className={className}
      whileHover={{ scale: 1.008, boxShadow: "0 6px 24px rgba(0,0,0,0.06)" }}
      transition={{ type: "spring", stiffness: 400, damping: 25 }}
      {...props}
    >
      {children}
    </motion.div>
  );
}

export function MotionButton({
  children,
  className,
  ...props
}: {
  children: ReactNode;
  className?: string;
} & MotionProps) {
  return (
    <motion.div
      whileTap={{ scale: 0.96 }}
      transition={{ type: "spring", stiffness: 500, damping: 30 }}
      className={className}
      {...props}
    >
      {children}
    </motion.div>
  );
}

export function PageWrapper({ children }: { children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}

export function StaggerList({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      className={className}
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: { transition: { staggerChildren: 0.05 } },
      }}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      className={className}
      variants={{
        hidden: { opacity: 0, y: 8 },
        visible: { opacity: 1, y: 0, transition: { duration: 0.2 } },
      }}
    >
      {children}
    </motion.div>
  );
}
