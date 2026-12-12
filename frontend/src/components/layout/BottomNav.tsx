import { Link, useLocation } from "react-router-dom";
import { Home, Cog, ScanLine, ClipboardList, Wrench } from "lucide-react";
import { useAuth } from "../../auth/AuthProvider";

const ITEMS = [
  { to: "/workspace", label: "Workspace", icon: Home },
  { to: "/machines", label: "Machines", icon: Cog },
  { to: "/scan", label: "Scan", icon: ScanLine, center: true },
  { to: "/work-orders", label: "Orders", icon: ClipboardList },
  { to: "/maintenance", label: "History", icon: Wrench },
];

export function BottomNav() {
  const { isAuthenticated, activeOrganization } = useAuth();
  const { pathname } = useLocation();
  if (!isAuthenticated) return null;
  if (activeOrganization?.role !== "MAINTENANCE_ENGINEER") return null;

  return (
    <nav className="bottom-nav" aria-label="Bottom navigation">
      <div className="bottom-nav__grid">
        {ITEMS.map(({ to, label, icon: Icon, center }) => {
          const active = pathname === to || pathname.startsWith(`${to}/`);
          if (center) {
            return (
              <div key={to} className="bottom-nav__center">
                <Link
                  to={to}
                  className="bottom-nav__scan"
                  aria-label="Scan machine QR tag"
                  aria-current={active ? "page" : undefined}
                >
                  <Icon size={26} aria-hidden="true" />
                </Link>
                <span className="bottom-nav__label bottom-nav__label--scan">{label}</span>
              </div>
            );
          }
          return (
            <Link
              key={to}
              to={to}
              className={`bottom-nav__item${active ? " bottom-nav__item--active" : ""}`}
              aria-current={active ? "page" : undefined}
            >
              <Icon size={22} aria-hidden="true" />
              <span className="bottom-nav__label">{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}