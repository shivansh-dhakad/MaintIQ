import { lazy } from "react";

/* Route level code splitting. The loader functions are shared by the lazy components
   and by preloadRoute, so hovering a nav link fetches the chunk before the click. */

const load = {
  dashboard: () => import("../pages/WorkspaceDashboardPage"),
  engineerWorkspace: () => import("../pages/EngineerHome"),
  workOrders: () => import("../pages/WorkOrdersPage"),
  assistant: () => import("../pages/AssistantPage"),
  machines: () => import("../pages/MachinesPages"),
  machineProfile: () => import("../pages/MachineDigitalProfile"),
  scan: () => import("../pages/ScanMachinePage"),
  diagnostics: () => import("../pages/DiagnosticsPage"),
  investigations: () => import("../pages/InvestigationsPage"),
  knowledge: () => import("../pages/KnowledgeExplorerPage"),
  maintenance: () => import("../pages/MaintenanceHistoryPage"),
  reports: () => import("../pages/ReportsPage"),
  settings: () => import("../pages/SettingsPage"),
  cacheAnalytics: () => import("../pages/CacheAnalyticsPage"),
  reliability: () => import("../pages/ReliabilityAnalyticsPage"),
  analyticsOverview: () => import("../pages/AnalyticsOverviewPage"),
  analyticsFleet: () => import("../pages/AnalyticsFleetPage"),
  analyticsFaults: () => import("../pages/AnalyticsFaultsPage"),
  analyticsRisk: () => import("../pages/AnalyticsRiskPage"),
  analyticsModel: () => import("../pages/AnalyticsModelPage"),
  adminOverview: () => import("../pages/AdminOverviewPage"),
  adminAssets: () => import("../pages/AdminAssetsPage"),
  adminWorkOrders: () => import("../pages/AdminWorkOrdersPage"),
  adminTeam: () => import("../pages/AdminTeamPage"),
  adminPerformance: () => import("../pages/AdminPerformancePage"),
  adminSystem: () => import("../pages/AdminSystemPage"),
  adminAudit: () => import("../pages/AdminAuditPage"),
  designSystem: () => import("../pages/DesignSystemPage"),
};

export const WorkspaceDashboardPage = lazy(async () => ({ default: (await load.dashboard()).WorkspaceDashboardPage }));
export const MachinesPage = lazy(async () => ({ default: (await load.machines()).MachinesPage }));
export const MachineDetailPage = lazy(async () => ({ default: (await load.machineProfile()).MachineDetailPage }));
export const ScanMachinePage = lazy(async () => ({ default: (await load.scan()).ScanMachinePage }));
export const DiagnosticsPage = lazy(async () => ({ default: (await load.diagnostics()).DiagnosticsPage }));
export const EngineerWorkspacePage = lazy(async () => ({ default: (await load.engineerWorkspace()).EngineerHome }));
export const WorkOrdersPage = lazy(async () => ({ default: (await load.workOrders()).WorkOrdersPage }));
export const AssistantPage = lazy(async () => ({ default: (await load.assistant()).AssistantPage }));
export const InvestigationsPage = lazy(async () => ({ default: (await load.investigations()).InvestigationsPage }));
export const KnowledgeExplorerPage = lazy(async () => ({ default: (await load.knowledge()).KnowledgeExplorerPage }));
export const MaintenanceHistoryPage = lazy(async () => ({ default: (await load.maintenance()).MaintenanceHistoryPage }));
export const ReportsPage = lazy(async () => ({ default: (await load.reports()).ReportsPage }));
export const SettingsPage = lazy(async () => ({ default: (await load.settings()).SettingsPage }));
export const CacheAnalyticsPage = lazy(async () => ({ default: (await load.cacheAnalytics()).CacheAnalyticsPage }));
export const ReliabilityAnalyticsPage = lazy(async () => ({ default: (await load.reliability()).ReliabilityAnalyticsPage }));
export const AnalyticsOverviewPage = lazy(async () => ({ default: (await load.analyticsOverview()).AnalyticsOverviewPage }));
export const AnalyticsFleetPage = lazy(async () => ({ default: (await load.analyticsFleet()).AnalyticsFleetPage }));
export const AnalyticsFaultsPage = lazy(async () => ({ default: (await load.analyticsFaults()).AnalyticsFaultsPage }));
export const AnalyticsRiskPage = lazy(async () => ({ default: (await load.analyticsRisk()).AnalyticsRiskPage }));
export const AnalyticsModelPage = lazy(async () => ({ default: (await load.analyticsModel()).AnalyticsModelPage }));
export const AdminOverviewPage = lazy(async () => ({ default: (await load.adminOverview()).AdminOverviewPage }));
export const AdminAssetsPage = lazy(async () => ({ default: (await load.adminAssets()).AdminAssetsPage }));
export const AdminWorkOrdersPage = lazy(async () => ({ default: (await load.adminWorkOrders()).AdminWorkOrdersPage }));
export const AdminTeamPage = lazy(async () => ({ default: (await load.adminTeam()).AdminTeamPage }));
export const AdminPerformancePage = lazy(async () => ({ default: (await load.adminPerformance()).AdminPerformancePage }));
export const AdminSystemPage = lazy(async () => ({ default: (await load.adminSystem()).AdminSystemPage }));
export const AdminAuditPage = lazy(async () => ({ default: (await load.adminAudit()).AdminAuditPage }));

// Dev-only route: the DEV guard lets the bundler drop this module from production builds.
export const DesignSystemPage = import.meta.env.DEV
  ? lazy(async () => ({ default: (await load.designSystem()).DesignSystemPage }))
  : null;

const ROUTE_PRELOADS: Record<string, () => Promise<unknown>> = {
  "/dashboard": load.dashboard,
  "/machines": load.machines,
  "/scan": load.scan,
  "/workspace": load.engineerWorkspace,
  "/work-orders": load.workOrders,
  "/assistant": load.assistant,
  "/diagnostics": load.diagnostics,
  "/investigations": load.investigations,
  "/knowledge": load.knowledge,
  "/maintenance": load.maintenance,
  "/reports": load.reports,
  "/settings": load.settings,
  "/analytics/cache": load.cacheAnalytics,
  "/analytics": load.analyticsOverview,
  "/analytics/fleet": load.analyticsFleet,
  "/analytics/faults": load.analyticsFaults,
  "/analytics/risk": load.analyticsRisk,
  "/analytics/model": load.analyticsModel,
  "/admin/assets": load.adminAssets,
  "/admin/work-orders": load.adminWorkOrders,
  "/admin/team": load.adminTeam,
  "/admin/performance": load.adminPerformance,
  "/admin/system": load.adminSystem,
  "/admin/audit": load.adminAudit,
  "/admin": load.adminOverview,
  ...(import.meta.env.DEV ? { "/design-system": load.designSystem } : {}),
};

/** Warm the chunk for a route so navigation does not wait on the network. */
export function preloadRoute(to: string) {
  const path = to.split(/[?#]/)[0] || "/";
  const key = Object.keys(ROUTE_PRELOADS)
    .sort((a, b) => b.length - a.length)
    .find((route) => path === route || path.startsWith(`${route}/`));
  if (key) void ROUTE_PRELOADS[key]!();
}