import type { SettingsRegistry } from "@g-ai/ui/settings";

export const UI_FONT_ID = "interface.text.font";
export const UI_TEXT_SIZE_ID = "interface.text.size";
export const UI_PADDING_SCALE_ID = "interface.padding.scale";

/** The faces UI → Font can select. The CSS names these same stacks. */
export const UI_FONT_STACKS = {
  atkinson: '"Atkinson Hyperlegible", system-ui, sans-serif',
  system: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  serif: 'Georgia, "Iowan Old Style", Palatino, "Palatino Linotype", serif',
} as const;

export type UiFontId = keyof typeof UI_FONT_STACKS;

const FONT_PROPERTY = "--ui-font";
const SCALE_PROPERTY = "--ui-font-scale";
const PADDING_PROPERTY = "--ui-padding-scale";

export function uiFontStack(id: unknown): string {
  return id === "system" || id === "serif" ? UI_FONT_STACKS[id] : UI_FONT_STACKS.atkinson;
}

/** A positive multiplier. Anything else is the drawn size. */
export function uiTextScale(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 1;
}

export interface UiTypeController {
  dispose(): void;
}

/**
 * Writes the font, its size modifier and the padding modifier onto the root.
 * Text sizes are `calc(Npx * var(--ui-font-scale, 1))`, faces use `var(--ui-font)`,
 * and padding is `calc(Npx * var(--ui-padding-scale, 1))`.
 */
export function createUiTypeController(settings: SettingsRegistry, root: HTMLElement): UiTypeController {
  let disposed = false;
  const apply = (): void => {
    if (disposed) return;
    if (settings.has(UI_FONT_ID)) root.style.setProperty(FONT_PROPERTY, uiFontStack(settings.get(UI_FONT_ID)));
    if (settings.has(UI_TEXT_SIZE_ID)) root.style.setProperty(SCALE_PROPERTY, String(uiTextScale(settings.get(UI_TEXT_SIZE_ID))));
    if (settings.has(UI_PADDING_SCALE_ID)) root.style.setProperty(PADDING_PROPERTY, String(uiTextScale(settings.get(UI_PADDING_SCALE_ID))));
  };
  apply();
  const stop = settings.subscribe(changed => {
    if (changed.has(UI_FONT_ID) || changed.has(UI_TEXT_SIZE_ID) || changed.has(UI_PADDING_SCALE_ID)) apply();
  });
  return {
    dispose() {
      disposed = true;
      stop();
      root.style.removeProperty(FONT_PROPERTY);
      root.style.removeProperty(SCALE_PROPERTY);
      root.style.removeProperty(PADDING_PROPERTY);
    },
  };
}
