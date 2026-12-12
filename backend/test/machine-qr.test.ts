import { describe, expect, it } from "vitest";
import {
  QR_TOKEN_PATTERN,
  extractQrToken,
  generateQrToken,
  machineQrUrl,
  renderMachineQrLabelPdf,
  renderMachineQrPng,
} from "../src/modules/core/machine-qr.js";

describe("machine QR identity", () => {
  it("issues unique opaque tokens", () => {
    const tokens = new Set(Array.from({ length: 200 }, () => generateQrToken()));
    expect(tokens.size).toBe(200);
    for (const token of tokens) expect(token).toMatch(QR_TOKEN_PATTERN);
  });

  it("builds a scan link and reads every supported payload form back", () => {
    const token = generateQrToken();
    const url = machineQrUrl("https://feron.example.com/", token);
    expect(url).toBe(`https://feron.example.com/scan?t=${token}`);
    expect(extractQrToken(url)).toBe(token);
    expect(extractQrToken(token)).toBe(token);
    expect(extractQrToken(`feron:machine:${token}`)).toBe(token);
    expect(extractQrToken(`  ${token.toUpperCase()}  `)).toBe(token);
  });

  it("rejects payloads that are not FERON machine labels", () => {
    expect(extractQrToken("")).toBeNull();
    expect(extractQrToken("hello")).toBeNull();
    expect(extractQrToken("https://example.com/machines/FER-MOT-001")).toBeNull();
    expect(extractQrToken("https://feron.example.com/scan?t=not-a-token")).toBeNull();
    expect(extractQrToken("javascript:alert(1)")).toBeNull();
  });

  it("renders a PNG image and a printable PDF label", async () => {
    const token = generateQrToken();
    const png = await renderMachineQrPng(machineQrUrl("https://feron.example.com", token));
    expect(png.subarray(1, 4).toString()).toBe("PNG");

    const pdf = await renderMachineQrLabelPdf({
      machineName: "Industrial Motor 01",
      machineId: "FER-MOT-001",
      location: "Production Unit A",
      qrPng: png,
    });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1_000);
  });
});
