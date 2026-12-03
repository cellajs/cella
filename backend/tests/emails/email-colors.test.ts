import { appConfig } from 'shared';
import { describe, expect, it } from 'vitest';

/** WCAG relative luminance of a `#rrggbb` color. */
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const channel = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

/** The dark panels a client that recolors a mail on its own puts behind it. */
const darkPanels = ['#121212', '#1e1e1e', '#2d2d2d'];

/**
 * An app sets its own mail colors in `brand/`: text and a button's label must read at 4.5:1, and the button show as a
 * shape at 3:1 (WCAG 1.4.11) on white and on a recolored dark panel, through its fill or its edge. A black button
 * vanishes on a recolored dark panel; this fails before such a color ships.
 */
describe('mail colors', () => {
  const { page, panel, text, muted, button, buttonEdge, buttonLabel } = appConfig.theme.email;

  it('keep text readable on the panel and the page', () => {
    expect(contrast(text, panel), 'text on panel').toBeGreaterThanOrEqual(4.5);
    for (const ground of [panel, page]) expect(contrast(muted, ground), `fine print on ${ground}`).toBeGreaterThanOrEqual(4.5);
  });

  it('keep the button readable, and visible on white and in a recoloring client', () => {
    expect(contrast(buttonLabel, button), 'label on button').toBeGreaterThanOrEqual(4.5);
    for (const ground of [panel, ...darkPanels]) {
      expect(Math.max(contrast(button, ground), contrast(buttonEdge, ground)), `button on ${ground}`).toBeGreaterThanOrEqual(3);
    }
  });
});
