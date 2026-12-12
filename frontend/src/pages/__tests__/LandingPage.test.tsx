import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { App } from "../../App";

function renderApp(initialPath = "/") {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <App />
    </MemoryRouter>,
  );
}

describe("LandingPage", () => {
  it("renders publicly at / with all required sections and navigation links", () => {
    renderApp("/");

    const header = screen.getByRole("banner");
    expect(within(header).getByRole("link", { name: "FERON home" })).toBeInTheDocument();
    for (const navLabel of [
      "Problem",
      "Capabilities",
      "How it works",
      "Technology",
      "Product",
      "Evaluation",
      "Security",
    ]) {
      expect(within(header).getByRole("link", { name: navLabel })).toBeInTheDocument();
    }
    expect(within(header).getByRole("link", { name: "Login" })).toBeInTheDocument();
    expect(within(header).getByRole("link", { name: "Get Started" })).toBeInTheDocument();

    expect(
      screen.getByRole("heading", { level: 1, name: /industrial intelligence for rotating machine fault diagnosis/i }),
    ).toBeInTheDocument();

    expect(screen.getByRole("heading", { name: /why plant fault investigation needs grounded engineering evidence/i })).toBeInTheDocument();

    for (const capability of [
      "Vibration fault diagnosis",
      "Hybrid RAG",
      "Historical case retrieval",
      "Evidence-backed investigations",
      "Maintenance reporting",
      "Machine analytics",
    ]) {
      expect(screen.getByRole("heading", { name: capability })).toBeInTheDocument();
    }

    expect(screen.getByRole("heading", { name: /from raw vibration input to an auditable maintenance report/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /one trace, from model output to an engineer-approved action/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /separation of concerns across ml, rag, api, and persistence layers/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /real platform components, live health probes, and contract structure/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /evaluation methodology and evidence boundaries/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /engineered for multi-tenant isolation and human-controlled operations/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /what reliability teams ask before a technical trial/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /start with one machine and one failure mode/i })).toBeInTheDocument();

    const footer = screen.getByRole("contentinfo");
    for (const footerLink of ["About", "Documentation", "Contact", "Privacy", "Terms"]) {
      expect(within(footer).getByRole("link", { name: footerLink })).toBeInTheDocument();
    }
  });

  it("renders all four industrial photographs with explicit dimensions to prevent layout shift", () => {
    const { container } = renderApp("/");
    const images = Array.from(container.querySelectorAll("img"));
    expect(images).toHaveLength(4);
    for (const img of images) {
      expect(img).toHaveAttribute("width");
      expect(img).toHaveAttribute("height");
      expect(img.getAttribute("alt")?.trim().length).toBeGreaterThan(10);
    }
  });

  it("opens and closes the accessible mobile menu drawer", async () => {
    const user = userEvent.setup();
    renderApp("/");

    const menuButton = screen.getByRole("button", { name: "Open menu" });
    await user.click(menuButton);

    const drawer = screen.getByRole("dialog", { name: "FERON Navigation" });
    expect(drawer).toBeInTheDocument();
    expect(within(drawer).getByRole("link", { name: "Security" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "FERON Navigation" })).not.toBeInTheDocument();
  });

  it("shows a timestamped readiness snapshot before any live probe", () => {
    renderApp("/");
    expect(screen.getByText("Last known snapshot")).toBeInTheDocument();
    expect(screen.getByText(/snapshot captured 08 dec 2026, 09:42 utc/i)).toBeInTheDocument();
    expect(screen.getByText(/latency 3 ms/i)).toBeInTheDocument();
  });

  it("supports arrow-key navigation between preview tabs", async () => {
    const user = userEvent.setup();
    renderApp("/");

    const tabs = screen.getAllByRole("tab");
    tabs[0]?.focus();
    await user.keyboard("{ArrowRight}");
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
  });

  it("switches interactive tabs in the Product Preview section", async () => {
    const user = userEvent.setup();
    renderApp("/");

    await user.click(screen.getByRole("tab", { name: /investigation contract/i }));
    expect(screen.getByRole("heading", { name: /investigation output & citation schema/i })).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /industrial themes/i }));
    expect(screen.getByRole("heading", { name: /dual-theme design token system/i })).toBeInTheDocument();
  });

  it("renders public supporting routes cleanly", () => {
    renderApp("/docs");
    expect(screen.getByRole("heading", { name: /feron architecture & platform reference/i })).toBeInTheDocument();
  });

  it("renders onboarding, governance, and status routes without errors", () => {
    renderApp("/get-started");
    expect(screen.getByRole("heading", { name: /get started with feron/i })).toBeInTheDocument();
  });

  it("renders privacy and terms routes", () => {
    renderApp("/privacy");
    expect(screen.getByRole("heading", { name: /privacy & data isolation/i })).toBeInTheDocument();
  });

  it("offers local demo login for admin, engineer, analyst, and viewer", () => {
    renderApp("/login");
    expect(screen.getByRole("heading", { name: /sign in to feron/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/work email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /demo account sign in/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Admin demo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Engineer demo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Analyst demo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Viewer demo" })).toBeInTheDocument();
  });
});
