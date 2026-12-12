import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  BarChart3,
  BookOpen,
  Boxes,
  Building2,
  ChartNoAxesCombined,
  ChevronDown,
  ClipboardList,
  Cog,
  FileText,
  Gauge,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Palette,
  ScanLine,
  Search,
  ShieldAlert,
  TrendingUp,
  Server,
  ShieldCheck,
  UserRound,
  Users,
  Wrench,
} from "lucide-react";
import { useAuth } from "../../auth/AuthProvider";
import { ThemeToggle } from "../../theme/ThemeToggle";
import { BrandMark } from "../landing/BrandMark";
import { BottomNav } from "./BottomNav";
import { Badge, Button, Drawer, LoadingIndicator, RubberNav } from "../ui";
import { preloadRoute } from "../../lib/routeModules";
import { roleHome } from "../../lib/home";

type Role = "ADMIN" | "MAINTENANCE_ENGINEER" | "ANALYST" | "VIEWER";
type NavItem = {
  to: string;
  label: string;
  short?: string;
  icon: typeof Home;
  permission?: Parameters<ReturnType<typeof useAuth>["hasPermission"]>[0];
};

/* Each role has its own sidebar. Permissions are still checked by every API route;
   these lists only decide which links a role sees, they are not the security boundary. */
const NAV_BY_ROLE: Record<Role, NavItem[]> = {
  ADMIN: [
    { to: "/admin", label: "Overview", icon: LayoutDashboard, permission: "settings:view_audit" },
    { to: "/scan", label: "Scan machine QR", short: "Scan", icon: ScanLine, permission: "machines:read" },
    { to: "/admin/assets", label: "Assets & Machines", short: "Assets", icon: Boxes, permission: "settings:view_audit" },
    { to: "/admin/team", label: "Users & Teams", short: "Teams", icon: Users, permission: "settings:view_audit" },
    { to: "/admin/work-orders", label: "Work Orders", short: "Orders", icon: ClipboardList, permission: "settings:view_audit" },
    { to: "/reports", label: "Operational Reports", short: "Reports", icon: FileText, permission: "reports:read" },
    { to: "/knowledge", label: "Knowledge Base", short: "Docs", icon: BookOpen, permission: "documents:read" },
    { to: "/admin/system", label: "System Health", short: "System", icon: Server, permission: "settings:view_audit" },
    { to: "/admin/audit", label: "Audit Logs", short: "Audit", icon: ShieldCheck, permission: "settings:view_audit" },
  ],
  MAINTENANCE_ENGINEER: [
    { to: "/scan", label: "Scan machine QR", short: "Scan", icon: ScanLine, permission: "machines:read" },
    { to: "/workspace", label: "My Workspace", short: "My work", icon: Home, permission: "machines:read" },
    { to: "/machines", label: "My Machines", short: "Machines", icon: Cog, permission: "machines:read" },
    { to: "/work-orders", label: "Work Orders", short: "Orders", icon: ClipboardList, permission: "machines:read" },
    { to: "/maintenance", label: "Maintenance History", short: "History", icon: Wrench, permission: "machines:read" },
    { to: "/knowledge", label: "Knowledge Explorer", short: "Docs", icon: BookOpen, permission: "documents:read" },
  ],
  ANALYST: [
    { to: "/scan", label: "Scan machine QR", short: "Scan", icon: ScanLine, permission: "machines:read" },
    { to: "/analytics", label: "Overview", short: "Overview", icon: TrendingUp, permission: "reports:read" },
    { to: "/analytics/fleet", label: "Fleet Explorer", short: "Fleet", icon: Boxes, permission: "reports:read" },
    { to: "/analytics/faults", label: "Faults & Failures", short: "Faults", icon: BarChart3, permission: "reports:read" },
    { to: "/analytics/risk", label: "Risk", short: "Risk", icon: Activity, permission: "reports:read" },
    { to: "/analytics/model", label: "Model & Data Quality", short: "Model", icon: Gauge, permission: "reports:read" },
    { to: "/reports", label: "Reports & Exports", short: "Reports", icon: FileText, permission: "reports:read" },
  ],
  VIEWER: [
    { to: "/scan", label: "Scan machine QR", short: "Scan", icon: ScanLine, permission: "machines:read" },
    { to: "/dashboard", label: "Overview", icon: LayoutDashboard, permission: "machines:read" },
    { to: "/machines", label: "Machines", icon: Cog, permission: "machines:read" },
    { to: "/diagnostics", label: "Diagnostics", icon: Gauge, permission: "diagnostics:read" },
    { to: "/investigations", label: "Investigations", icon: Activity, permission: "investigations:read" },
    { to: "/knowledge", label: "Knowledge Explorer", short: "Docs", icon: BookOpen, permission: "documents:read" },
    { to: "/reports", label: "Reports", icon: FileText, permission: "reports:read" },
  ],
};

const ACCOUNT_NAV: NavItem[] = [
  { to: "/profile", label: "Profile & sessions", icon: UserRound },
  { to: "/settings", label: "Settings", icon: Cog, permission: "settings:read" },
  { to: "/organization", label: "Organization access", icon: Building2, permission: "settings:manage_members" },
];

function allowedNav(items: NavItem[], hasPermission: ReturnType<typeof useAuth>["hasPermission"]): NavItem[] {
  return items.filter((item) => !item.permission || hasPermission(item.permission));
}

const PUBLIC_NAV: NavItem[] = [
  { to: "/", label: "Public overview", short: "Overview", icon: Home },
  { to: "/status", label: "System status", short: "Status", icon: Activity },
  ...(import.meta.env.DEV ? [{ to: "/design-system", label: "Design system", short: "Design", icon: Palette }] : []),
];

/** The most specific item that matches the path, so /admin/system marks System, not Overview. */
function activeSection(items: readonly { to: string }[], pathname: string): string {
  let best = "";
  for (const item of items) {
    const matches = item.to === "/" ? pathname === "/" : pathname === item.to || pathname.startsWith(`${item.to}/`);
    if (matches && item.to.length > best.length) best = item.to;
  }
  return best;
}

function Brand({ to }: { to: string }) {
  return (
    <Link to={to} className="pub-brand dock__brand" aria-label="FERON home">
      <BrandMark />
    </Link>
  );
}

/** Full navigation, used inside the mobile drawer. */
function Nav({ onNavigate, authenticated, label }: { onNavigate?: () => void; authenticated: boolean; label: string }) {
  const { activeOrganization, hasPermission } = useAuth();
  const { pathname } = useLocation();
  const role = (activeOrganization?.role ?? "VIEWER") as Role;
  const primary = authenticated ? allowedNav(NAV_BY_ROLE[role], hasPermission) : PUBLIC_NAV;
  const account = authenticated ? allowedNav(ACCOUNT_NAV, hasPermission) : [];
  const active = activeSection([...primary, ...account], pathname);
  return (
    <nav className="nav" aria-label={label}>
      {authenticated ? <p className="nav__section-label">{role === "ADMIN" ? "Administration" : role === "ANALYST" ? "Analytics" : "Workspace"}</p> : null}
      {primary.map(({ to, label: text, icon: Icon }) => (
        <Link key={to} to={to} className="nav__link" aria-current={to === active ? "page" : undefined} onClick={onNavigate}>
          <Icon size={18} aria-hidden="true" />
          <span>{text}</span>
        </Link>
      ))}
      {account.length ? (
        <>
          <p className="nav__section-label">Account</p>
          {account.map(({ to, label: text, icon: Icon }) => (
            <Link key={to} to={to} className="nav__link" aria-current={to === active ? "page" : undefined} onClick={onNavigate}>
              <Icon size={18} aria-hidden="true" />
              <span>{text}</span>
            </Link>
          ))}
        </>
      ) : null}
    </nav>
  );
}

/** Jump to any page the signed in role can open. Ctrl or Cmd plus K focuses it. */
function JumpSearch({ items }: { items: NavItem[] }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => item.label.toLowerCase().includes(needle));
  }, [items, query]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    setOpen(false);
    setQuery("");
  }, [pathname]);

  return (
    <div className="dock__searchwrap" ref={wrapRef}>
      <label className="dock__search">
        <Search size={16} aria-hidden="true" />
        <span className="sr-only">Jump to page</span>
        <input
          ref={inputRef}
          value={query}
          placeholder="Jump to"
          autoComplete="off"
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && matches[0]) {
              event.preventDefault();
              navigate(matches[0].to);
            }
            if (event.key === "Escape") {
              setOpen(false);
              inputRef.current?.blur();
            }
          }}
        />
        <kbd>Ctrl K</kbd>
      </label>
      {open ? (
        <div className="dock__results">
          {matches.length ? (
            <ul>
              {matches.map(({ to, label, icon: Icon }) => (
                <li key={to}>
                  <Link to={to}>
                    <Icon size={16} aria-hidden="true" />
                    <span>{label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="dock__results-empty">No matching page</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ProfileMenu({
  displayName,
  email,
  initials,
  organization,
  role,
  items,
  onSignOut,
}: {
  displayName: string;
  email?: string;
  initials: string;
  organization?: string;
  role?: string;
  items: NavItem[];
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="dock-pop" ref={ref}>
      <button
        type="button"
        className="dock-avatar"
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`Account menu for ${displayName}`}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="dock-avatar__mark">{initials}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div className="dock-pop__panel">
          <div className="dock-pop__head">
            <strong>{displayName}</strong>
            {email ? <span>{email}</span> : null}
            {organization ? <Badge tone="info">{organization}{role ? ` · ${role}` : ""}</Badge> : null}
          </div>
          <div className="dock-pop__list">
            {items.map(({ to, label, icon: Icon }) => (
              <Link key={to} to={to} className="dock-pop__item">
                <Icon size={16} aria-hidden="true" />
                <span>{label}</span>
              </Link>
            ))}
            <button type="button" className="dock-pop__item" onClick={onSignOut}>
              <LogOut size={16} aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AppShell() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, activeOrganization, user, logout, hasPermission } = useAuth();
  const role = (activeOrganization?.role ?? "VIEWER") as Role;
  useEffect(() => setMenuOpen(false), [pathname]);

  const displayName = user?.fullName ?? user?.email ?? "Account";
  const initials = useMemo(
    () => displayName.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase(),
    [displayName],
  );

  const primary = isAuthenticated ? allowedNav(NAV_BY_ROLE[role], hasPermission) : PUBLIC_NAV;
  const accountNav = isAuthenticated ? allowedNav(ACCOUNT_NAV, hasPermission) : [];
  const searchItems = useMemo(() => [...primary, ...accountNav], [primary, accountNav]);
  const activePrimary = activeSection(primary, pathname);
  const primaryTabs = primary.map(({ to, label: text, short, icon: Icon }) => ({
    to,
    label: short ?? text,
    title: text,
    icon: <Icon size={16} aria-hidden="true" />,
  }));

  async function signOut() {
    await logout();
    navigate("/login", { replace: true });
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to main content</a>

      <div className="dock-wrap">
        <header className="dock">
          <Button className="dock__menu" variant="ghost" iconOnly aria-label="Open navigation" onClick={() => setMenuOpen(true)}>
            <Menu size={20} aria-hidden="true" />
          </Button>
          <Brand to={isAuthenticated ? roleHome(activeOrganization?.role) : "/"} />

          <div className="dock__tabs">
            <RubberNav
              className="dock-rubber"
              label="Primary"
              items={primaryTabs}
              activeTo={activePrimary}
              onPrefetch={preloadRoute}
              onSelect={(to) => navigate(to)}
            />
          </div>

          <div className="dock__spacer" />
          {isAuthenticated ? <JumpSearch items={searchItems} /> : null}
          <ThemeToggle />
          {isAuthenticated ? (
            <ProfileMenu
              displayName={displayName}
              email={user?.email}
              initials={initials}
              organization={activeOrganization?.organizationName}
              role={activeOrganization?.role}
              items={accountNav}
              onSignOut={() => void signOut()}
            />
          ) : (
            <Link to="/login" className="btn btn--secondary btn--sm">Sign in</Link>
          )}
        </header>
      </div>

      <main id="main-content" className="content" tabIndex={-1}>
        <Suspense
          fallback={
            <div className="page-loading">
              <LoadingIndicator />
            </div>
          }
        >
          <Outlet />
        </Suspense>
      </main>

      <Drawer open={menuOpen} onClose={() => setMenuOpen(false)} title="Navigation" side="left">
        <Nav onNavigate={() => setMenuOpen(false)} authenticated={isAuthenticated} label="Mobile" />
      </Drawer>

      <BottomNav />
    </div>
  );
}