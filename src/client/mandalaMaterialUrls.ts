/** Vite resolves these local tiles in both the editor and games importing the viewer. */
export function mandalaMaterialUrl(filename: string): string {
  return new URL(`./assets/mandala-materials/${filename}`, import.meta.url).href;
}
