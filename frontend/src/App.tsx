import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthProvider";
import { roleHome } from "./lib/home";
import { ProtectedRoute } from "./auth/ProtectedRoute";
import { PublicLayout } from "./components/landing/PublicLayout";
import { AppShell } from "./components/layout/AppShell";
import { DocumentationPage } from "./pages/DocumentationPage";
import { ForbiddenPage } from "./pages/ForbiddenPage";
import { ForgotPasswordPage } from "./pages/ForgotPasswordPage";
import { GetStartedPage } from "./pages/GetStartedPage";
import { LandingPage } from "./pages/LandingPage";
import { LoginPage } from "./pages/LoginPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { OrganizationAccessPage } from "./pages/OrganizationAccessPage";
import { ProfilePage } from "./pages/ProfilePage";
import { PublicInfoPage } from "./pages/PublicInfoPage";
import { RegisterPage } from "./pages/RegisterPage";
import { ResetPasswordPage } from "./pages/ResetPasswordPage";
import { StatusPage } from "./pages/StatusPage";
import { UnauthorizedPage } from "./pages/UnauthorizedPage";
import { VerifyEmailPage } from "./pages/VerifyEmailPage";
import { ThemeProvider } from "./theme/ThemeProvider";
import {
  AdminAssetsPage,
  AdminAuditPage,
  AssistantPage,
  EngineerWorkspacePage,
  AdminOverviewPage,
  AdminPerformancePage,
  AdminSystemPage,
  AdminTeamPage,
  AdminWorkOrdersPage,
  CacheAnalyticsPage,
  DesignSystemPage,
  DiagnosticsPage,
  InvestigationsPage,
  KnowledgeExplorerPage,
  MachineDetailPage,
  MachinesPage,
  ScanMachinePage,
  MaintenanceHistoryPage,
  AnalyticsOverviewPage,
  AnalyticsFleetPage,
  AnalyticsFaultsPage,
  AnalyticsRiskPage,
  AnalyticsModelPage,
  ReportsPage,
  SettingsPage,
  WorkOrdersPage,
  WorkspaceDashboardPage,
} from "./lib/routeModules";

function createQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false } },
  });
}

const CONTACT_ITEMS = [
  {
    heading: "Engineering & Deployment Inquiries",
    body: "For plant onboarding, custom sensor connectors, or deployment planning, contact your FERON workspace administrator or review the setup guide at /get-started.",
  },
  {
    heading: "Platform Operations",
    body: "Live API, PostgreSQL, Redis, Qdrant, and FastAPI readiness status is publicly observable at /status.",
  },
] as const;

const PRIVACY_ITEMS = [
  {
    heading: "Organization-Level Data Isolation",
    body: "FERON scopes uploaded technical manuals, machine telemetry, and historical failure records to their owning organization across PostgreSQL and Qdrant vector collections.",
  },
  {
    heading: "Zero Secret Exposure & Structured Auditing",
    body: "Logs automatically redact secrets and API keys while preserving request IDs for diagnostic traceability.",
  },
] as const;

const TERMS_ITEMS = [
  {
    heading: "Advisory Diagnostics Only",
    body: "FERON provides evidence-backed fault investigations and maintenance recommendations for review by qualified personnel. Autonomous execution of physical machine operations is strictly prohibited.",
  },
  {
    heading: "Evidence & Citation Governance",
    body: "Technical claims derived from retrieved plant documentation require source citations, and retrieved content is processed as untrusted input.",
  },
] as const;

/** A signed-in visitor opens their own workspace instead of the public landing page. */
function RootRoute() {
  const { isAuthenticated, activeOrganization } = useAuth();
  if (isAuthenticated) return <Navigate to={roleHome(activeOrganization?.role)} replace />;
  return <LandingPage />;
}

export function App() {
  const [queryClient] = useState(createQueryClient);

  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Routes>
            <Route element={<PublicLayout />}>
              <Route index element={<RootRoute />} />
              <Route path="docs" element={<DocumentationPage />} />
              <Route path="login" element={<LoginPage />} />
              <Route path="register" element={<RegisterPage />} />
              <Route path="verify-email" element={<VerifyEmailPage />} />
              <Route path="forgot-password" element={<ForgotPasswordPage />} />
              <Route path="reset-password" element={<ResetPasswordPage />} />
              <Route path="unauthorized" element={<UnauthorizedPage />} />
              <Route path="forbidden" element={<ForbiddenPage />} />
              <Route path="get-started" element={<GetStartedPage />} />
              <Route
                path="contact"
                element={
                  <PublicInfoPage
                    eyebrow="Contact"
                    title="Contact FERON"
                    description="Deployment support, architecture guidance, and live readiness resources."
                    items={CONTACT_ITEMS}
                  />
                }
              />
              <Route
                path="privacy"
                element={
                  <PublicInfoPage
                    eyebrow="Governance"
                    title="Privacy & Data Isolation"
                    description="How FERON isolates industrial telemetry, technical manuals, and audit logs."
                    items={PRIVACY_ITEMS}
                  />
                }
              />
              <Route
                path="terms"
                element={
                  <PublicInfoPage
                    eyebrow="Governance"
                    title="Operational Terms & Safety Boundaries"
                    description="Engineering boundaries governing advisory fault investigations."
                    items={TERMS_ITEMS}
                  />
                }
              />
              <Route path="*" element={<NotFoundPage />} />
            </Route>

            <Route element={<AppShell />}>
              <Route path="status" element={<StatusPage />} />
              <Route path="dashboard" element={<ProtectedRoute requiredPermission="machines:read"><WorkspaceDashboardPage /></ProtectedRoute>} />
              <Route path="workspace" element={<ProtectedRoute requiredPermission="machines:read"><EngineerWorkspacePage /></ProtectedRoute>} />
              <Route path="work-orders" element={<ProtectedRoute requiredPermission="machines:read"><WorkOrdersPage /></ProtectedRoute>} />
              <Route path="assistant" element={<ProtectedRoute requiredPermission="investigations:read"><AssistantPage /></ProtectedRoute>} />
              <Route path="machines" element={<ProtectedRoute requiredPermission="machines:read"><MachinesPage /></ProtectedRoute>} />
              <Route path="machines/:id" element={<ProtectedRoute requiredPermission="machines:read"><MachineDetailPage /></ProtectedRoute>} />
              <Route path="scan" element={<ProtectedRoute requiredPermission="machines:read"><ScanMachinePage /></ProtectedRoute>} />
              <Route path="diagnostics" element={<ProtectedRoute requiredPermission="diagnostics:read"><DiagnosticsPage /></ProtectedRoute>} />
              <Route path="investigations" element={<ProtectedRoute requiredPermission="investigations:read"><InvestigationsPage /></ProtectedRoute>} />
              <Route path="knowledge" element={<ProtectedRoute requiredPermission="documents:read"><KnowledgeExplorerPage /></ProtectedRoute>} />
              <Route path="maintenance" element={<ProtectedRoute requiredPermission="machines:read"><MaintenanceHistoryPage /></ProtectedRoute>} />
              <Route path="reports" element={<ProtectedRoute requiredPermission="reports:read"><ReportsPage /></ProtectedRoute>} />
              <Route path="analytics" element={<ProtectedRoute requiredPermission="reports:read"><AnalyticsOverviewPage /></ProtectedRoute>} />
              <Route path="analytics/fleet" element={<ProtectedRoute requiredPermission="reports:read"><AnalyticsFleetPage /></ProtectedRoute>} />
              <Route path="analytics/faults" element={<ProtectedRoute requiredPermission="reports:read"><AnalyticsFaultsPage /></ProtectedRoute>} />
              <Route path="analytics/risk" element={<ProtectedRoute requiredPermission="reports:read"><AnalyticsRiskPage /></ProtectedRoute>} />
              <Route path="analytics/model" element={<ProtectedRoute requiredPermission="reports:read"><AnalyticsModelPage /></ProtectedRoute>} />
              <Route path="settings" element={<ProtectedRoute requiredPermission="settings:read"><SettingsPage /></ProtectedRoute>} />
              <Route
                path="analytics/cache"
                element={
                  <ProtectedRoute requiredPermission="reports:read">
                    <CacheAnalyticsPage />
                  </ProtectedRoute>
                }
              />
              <Route path="admin" element={<ProtectedRoute requiredPermission="settings:view_audit"><AdminOverviewPage /></ProtectedRoute>} />
              <Route path="admin/assets" element={<ProtectedRoute requiredPermission="settings:view_audit"><AdminAssetsPage /></ProtectedRoute>} />
              <Route path="admin/work-orders" element={<ProtectedRoute requiredPermission="settings:view_audit"><AdminWorkOrdersPage /></ProtectedRoute>} />
              <Route path="admin/team" element={<ProtectedRoute requiredPermission="settings:view_audit"><AdminTeamPage /></ProtectedRoute>} />
              <Route path="admin/performance" element={<ProtectedRoute requiredPermission="settings:view_audit"><AdminPerformancePage /></ProtectedRoute>} />
              <Route path="admin/system" element={<ProtectedRoute requiredPermission="settings:view_audit"><AdminSystemPage /></ProtectedRoute>} />
              <Route path="admin/audit" element={<ProtectedRoute requiredPermission="settings:view_audit"><AdminAuditPage /></ProtectedRoute>} />
              <Route
                path="profile"
                element={
                  <ProtectedRoute>
                    <ProfilePage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="organization"
                element={
                  <ProtectedRoute requiredPermission="settings:read">
                    <OrganizationAccessPage />
                  </ProtectedRoute>
                }
              />
              {DesignSystemPage ? <Route path="design-system" element={<DesignSystemPage />} /> : null}
            </Route>
            </Routes>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}