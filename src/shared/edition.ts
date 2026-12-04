export function isEdgeEdition(): boolean {
  return (globalThis as { pageLingoEdge?: boolean }).pageLingoEdge === true;
}

export const browserProduct = isEdgeEdition() ? "Edge" : "Firefox";

export const localTranslationEngineLabel = isEdgeEdition() ? "PageLingo 本地翻译" : "Firefox 本地翻译";

export const EDGE_LANGUAGE_PACK_CHANNEL = "pagelingo-edge-language-packs";
