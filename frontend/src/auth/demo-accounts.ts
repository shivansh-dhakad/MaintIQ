export const DEMO_LOGIN_OPTIONS = [
  { account: "admin", label: "Admin" },
  { account: "engineer", label: "Engineer" },
  { account: "analyst", label: "Analyst" },
  { account: "viewer", label: "Viewer" },
] as const;

export type DemoLoginAccount = (typeof DEMO_LOGIN_OPTIONS)[number]["account"];
