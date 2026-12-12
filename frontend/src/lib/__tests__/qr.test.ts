import { describe, expect, it } from "vitest";
import { parseQrPayload } from "../qr";

const TOKEN = "a".repeat(64);

describe("parseQrPayload", () => {
  it("reads the FERON scan link, the prefixed form and a bare token", () => {
    expect(parseQrPayload(`https://feron.example.com/scan?t=${TOKEN}`)).toBe(TOKEN);
    expect(parseQrPayload(`feron:machine:${TOKEN}`)).toBe(TOKEN);
    expect(parseQrPayload(TOKEN)).toBe(TOKEN);
    expect(parseQrPayload(` ${TOKEN.toUpperCase()} `)).toBe(TOKEN);
  });

  it("rejects codes that are not FERON machine labels", () => {
    expect(parseQrPayload("")).toBeNull();
    expect(parseQrPayload("https://example.com/machines/FER-MOT-001")).toBeNull();
    expect(parseQrPayload("https://feron.example.com/scan?t=short")).toBeNull();
    expect(parseQrPayload("not a url")).toBeNull();
  });
});
