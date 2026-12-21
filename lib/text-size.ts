/*
 * Settings > Accessibility > Text size. The choice is kept in this browser
 * (localStorage) and set as data-text-size on <html> before the page paints,
 * so everything in the app (text, spacing, pop-ups) is scaled together.
 * The scale for each size is in app/globals.css.
 */

export const TEXT_SIZES = [
  { value: "default", label: "Default", hint: "100%" },
  { value: "large", label: "Large", hint: "115%" },
  { value: "larger", label: "Larger", hint: "130%" },
] as const;

export type TextSize = (typeof TEXT_SIZES)[number]["value"];

export const TEXT_SIZE_KEY = "text-size";

export function isTextSize(value: unknown): value is TextSize {
  return TEXT_SIZES.some((size) => size.value === value);
}

/**
 * Runs in <head> before anything is shown: puts the saved size on <html>.
 * Plain JavaScript in a string, because it runs before React loads.
 */
export const TEXT_SIZE_SCRIPT = `try{var s=localStorage.getItem(${JSON.stringify(
  TEXT_SIZE_KEY,
)});if(s==="large"||s==="larger")document.documentElement.dataset.textSize=s}catch(e){}`;
