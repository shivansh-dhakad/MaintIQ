import type { Role } from "@feron/contracts";

export const DEMO_ORGANIZATION_SLUG = "feron-demo-organization";
export const DEMO_LOGIN_ACCOUNT_KEYS = ["admin", "engineer", "analyst", "viewer"] as const;

export type DemoLoginAccount = (typeof DEMO_LOGIN_ACCOUNT_KEYS)[number];

export const DEMO_LOGIN_ACCOUNTS: Record<DemoLoginAccount, { email: string; fullName: string; role: Role }> = {
  admin: { email: "admin@feron.test", fullName: "Demo Administrator", role: "ADMIN" },
  engineer: { email: "engineer@feron.test", fullName: "Demo Maintenance Engineer", role: "MAINTENANCE_ENGINEER" },
  analyst: { email: "analyst@feron.test", fullName: "Demo Analyst", role: "ANALYST" },
  viewer: { email: "viewer@feron.test", fullName: "Demo Viewer", role: "VIEWER" },
};

export const DEMO_SEED_ACCOUNTS = Object.values(DEMO_LOGIN_ACCOUNTS);
