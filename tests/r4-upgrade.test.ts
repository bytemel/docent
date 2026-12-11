import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { shareText, whatsappHref } from "@/components/editor/SendStage";
import { EXAMPLE_DOC } from "@/lib/example";
import { remPx } from "@/lib/map";
import { decodeDoc, encodeDoc } from "@/lib/share";
import { site } from "@/strings/pages";

describe("WhatsApp message", () => {
  it("leads with the title, then distance, time, modes and the arrival note", () => {
    const lines = shareText(EXAMPLE_DOC).split("\n");
    expect(lines[0]).toBe(EXAMPLE_DOC.title);
    expect(lines[1]).toMatch(/^[\d.]+ (m|km), about \d+ min \([a-z, ]+\)\. Tap the link/);
    expect(lines[2]).toBe(`When you arrive: ${EXAMPLE_DOC.arrival!.note}`);
  });
  it("drops empty title and arrival lines", () => {
    const text = shareText({ ...EXAMPLE_DOC, title: " ", arrival: { note: "" } });
    expect(text.split("\n")).toHaveLength(1);
  });
  it("puts the link last in the wa.me text", () => {
    const href = whatsappHref("Hi", "https://docent.example/r?d=abc");
    expect(decodeURIComponent(href.split("text=")[1])).toBe("Hi\nhttps://docent.example/r?d=abc");
  });
});

describe("big screens", () => {
  it("keeps px offsets as they are on the server", () => {
    expect(remPx(424)).toBe(424);
  });
  it("grows the root size only above 1600 px", () => {
    const css = readFileSync(path.join(__dirname, "../src/app/globals.css"), "utf8");
    expect(css).toMatch(/@media \(min-width: 1600px\) \{\s*html \{\s*font-size: min\(calc\(1rem \+ \(100vw - 1600px\) \* 0\.01\), 2rem\);/);
  });
});

describe("footer", () => {
  it("lists the other free tools, not Docent itself", () => {
    const labels = site.moreToolsList.map((l) => l.label);
    expect(labels).toContain("Site Launch Check");
    expect(labels).not.toContain("Docent");
    expect(site.moreToolsList.every((l) => l.href.startsWith("https://"))).toBe(true);
  });
});

describe("share links", () => {
  it("still decodes a link made by the live site before this change", () => {
    const fixture = readFileSync(path.join(__dirname, "fixtures/live-link-2026-12-11.txt"), "utf8").trim();
    const doc = decodeDoc(fixture);
    expect(doc?.title).toBe("Directions to Kangemi");
    expect(doc?.segments[0].mode).toBe("matatu");
    expect(decodeDoc(encodeDoc(doc!))?.title).toBe(doc!.title);
  });
});
