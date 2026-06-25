import type { ReactNode } from "react";

export { AdminBadge, type AdminBadgeTone } from "./admin-badge";
export { ConfirmDialog } from "./confirm-dialog";
export { EmptyState } from "./empty-state";
export { ErrorState } from "./error-state";
export {
  ErrorBoundary,
  PageErrorBoundary,
  ComponentErrorBoundary,
  AsyncErrorBoundary,
  withErrorBoundary,
  useErrorHandler,
  trackError,
  type ErrorContext,
} from "./error-boundary";
export { KpiCard, type KpiTone } from "./kpi-card";
export { PageHeader } from "./page-header";
export { RelativeTime, AbsoluteTime } from "./relative-time";
export { SearchInput } from "./search-input";
export {
  SkeletonBlock,
  SkeletonCard,
  SkeletonKpiGrid,
  SkeletonTable,
} from "./skeleton";
export { HeroKpi, type HeroKpiTone } from "./hero-kpi";
export { AdminTable, type BulkAction } from "./admin-table";
export { Sparkline, type SparklineTone } from "@/components/ui/sparkline";
export { DonutChart, type DonutSlice, type DonutChartProps } from "@/components/ui/donut-chart";
export {
  DashboardCard,
  DashboardStat,
  DashboardChart,
  DashboardCardActions,
} from "./dashboard-card";
export { PercentageChangeBadge } from "./percentage-change-badge";
export { Breadcrumbs, type BreadcrumbItem } from "./breadcrumbs";
export { AppFooter, LastUpdated } from "./footer";
export {
  FunnelVisual,
  ImpactText,
  ContextualAction,
  HealthPulse,
  ApprovalCard,
  ClientHealthScore,
  PipelineStep,
  TrendSparkline,
  TrendIndicator,
  QuotaBar,
  ServiceConnectivityGrid,
  DataFreshnessGrid,
  ConfirmationDialog,
  ToastContainer,
  useToast,
  AgeBadge,
  type FunnelStep,
  type ApprovalCardProps,
  type TrendSparklineProps,
  type QuotaBarProps,
  type ServiceStatus,
  type FreshnessEntry,
  type ConfirmationDialogProps,
  type ToastType,
  type ToastMessage,
} from "./shared-visuals";
export {
  PageWrapper,
  MotionCard,
  MotionButton,
  StaggerList,
  StaggerItem,
  pageTransition,
  cardHover,
  buttonTap,
  staggerContainer,
  staggerItem,
  fadeInUp,
  scaleIn,
  slideInRight,
  successPulse,
  shakeAnimation,
} from "./motion";
export {
  OnboardingTour,
  EmptyState as V3EmptyState,
  CelebrationOverlay,
  HealthScoreRing,
  MetricCounter,
  TrendBadge,
  StatusDot,
  SectionHeader,
  DataBadge,
  GradientCard,
  LoadingDots,
  Kbd,
  SparkleIcon,
  ProgressBarWithLabel,
} from "./v3-extras";

export function FilterBar({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-end">
      {children}
    </div>
  );
}
