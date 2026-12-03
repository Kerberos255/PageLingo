export function isEdgeEdition(): boolean {
  return (globalThis as { pageLingoEdge?: boolean }).pageLingoEdge === true;
}

export const browserProduct = isEdgeEdition() ? "Edge" : "Firefox";
