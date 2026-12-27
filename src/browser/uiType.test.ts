// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createSettingsRegistry } from "@g-ai/ui/settings";
import { UI_PARAMETERS } from "../settings/uiParameters.js";
import { UI_FONT_ID, UI_FONT_STACKS, UI_PADDING_SCALE_ID, UI_TEXT_SIZE_ID, createUiTypeController, uiFontStack, uiTextScale } from "./uiType.js";

describe("UI type", () => {
  it("defaults to Atkinson Hyperlegible at the drawn size, and follows a change until disposed", () => {
    const settings = createSettingsRegistry({ storage: null });
    settings.register(UI_PARAMETERS);
    expect(settings.get(UI_FONT_ID)).toBe("atkinson");
    expect(settings.get(UI_TEXT_SIZE_ID)).toBe(1);
    expect(settings.get(UI_PADDING_SCALE_ID)).toBe(1);
    expect(settings.spec(UI_FONT_ID)?.home).toEqual({ tab: "interface", section: "text", level: "main" });
    expect(settings.spec(UI_PADDING_SCALE_ID)?.home).toEqual({ tab: "interface", section: "text", level: "main" });
    expect(settings.spec(UI_TEXT_SIZE_ID)?.bounds?.({ } as never)).toMatchObject({ min: 0.75, max: 2 });
    expect(settings.spec(UI_PADDING_SCALE_ID)?.bounds?.({ } as never)).toMatchObject({ min: 0.75, max: 2 });

    const root = document.createElement("section");
    const type = createUiTypeController(settings, root);
    expect(root.style.getPropertyValue("--ui-font")).toBe(UI_FONT_STACKS.atkinson);
    expect(root.style.getPropertyValue("--ui-font-scale")).toBe("1");
    expect(root.style.getPropertyValue("--ui-padding-scale")).toBe("1");
    settings.set(UI_FONT_ID, "serif");
    settings.set(UI_TEXT_SIZE_ID, 1.5);
    settings.set(UI_PADDING_SCALE_ID, 0.75);
    expect(root.style.getPropertyValue("--ui-font")).toBe(UI_FONT_STACKS.serif);
    expect(root.style.getPropertyValue("--ui-font-scale")).toBe("1.5");
    expect(root.style.getPropertyValue("--ui-padding-scale")).toBe("0.75");
    type.dispose();
    expect(root.style.getPropertyValue("--ui-font")).toBe("");
    expect(root.style.getPropertyValue("--ui-font-scale")).toBe("");
    expect(root.style.getPropertyValue("--ui-padding-scale")).toBe("");
    settings.set(UI_FONT_ID, "system");
    expect(root.style.getPropertyValue("--ui-font")).toBe("");
  });

  it("keeps an unknown face and a non-positive size on the default", () => {
    expect(uiFontStack("nope")).toBe(UI_FONT_STACKS.atkinson);
    expect(uiFontStack("system")).toBe(UI_FONT_STACKS.system);
    expect(uiTextScale(1.25)).toBe(1.25);
    expect(uiTextScale(0)).toBe(1);
    expect(uiTextScale(-2)).toBe(1);
    expect(uiTextScale("1")).toBe(1);
  });

  it("ships Atkinson Hyperlegible, and the stylesheet names the same stacks the setting applies", () => {
    const root = join(import.meta.dirname, "../..");
    const css = readFileSync(join(root, "assets/theme.css"), "utf8");
    for (const stack of Object.values(UI_FONT_STACKS)) expect(css).toContain(stack);
    for (const file of ["Regular", "Bold", "Italic", "BoldItalic"]) {
      const name = `AtkinsonHyperlegible-${file}.woff2`;
      expect(css).toContain(name);
      const bytes = readFileSync(join(root, "assets/fonts", name));
      expect(bytes.subarray(0, 4).toString("ascii")).toBe("wOF2");
    }
    expect(readFileSync(join(root, "assets/fonts/OFL.txt"), "utf8")).toContain("SIL Open Font License");
    expect(css).toContain("--ui-padding-scale: 1");
  });
});
