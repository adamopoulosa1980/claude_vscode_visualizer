// Appearance: the panel follows the VS Code colour theme ("theme", default)
// or keeps the original neon look ("neon"). Only CSS changes: themeStyles.ts
// applies under <html data-aviz="theme"> and maps the panel onto the
// --vscode-* variables, which VS Code updates live on theme switches.
//
// The neural map deliberately keeps its own dark neon look in both modes.
export type Appearance = "theme" | "neon"

export function setAppearance(next: Appearance) {
  document.documentElement.dataset.aviz = next === "neon" ? "neon" : "theme"
}
