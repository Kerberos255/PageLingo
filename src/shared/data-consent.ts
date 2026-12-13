import { isEdgeEdition } from "./edition";

const EDGE_WEBSITE = "edgeConsentWebsiteContent";
const EDGE_AUTH = "edgeConsentAuthenticationInfo";

export type ExternalDataCollectionPermission = "websiteContent" | "authenticationInfo";

type FirefoxPermissionsWithDataCollection = browser.permissions.Permissions & {
  data_collection: ExternalDataCollectionPermission[];
};

function externalTranslationPermissionSpec(hasApiKey: boolean): FirefoxPermissionsWithDataCollection {
  return {
    data_collection: hasApiKey
      ? ["websiteContent", "authenticationInfo"]
      : ["websiteContent"],
  };
}

export async function hasExternalTranslationConsent(hasApiKey: boolean): Promise<boolean> {
  if (isEdgeEdition()) {
    const data = await browser.storage.local.get([EDGE_WEBSITE, EDGE_AUTH]);
    return data[EDGE_WEBSITE] === true && (!hasApiKey || data[EDGE_AUTH] === true);
  }
  return browser.permissions.contains(externalTranslationPermissionSpec(hasApiKey));
}

export async function requestExternalTranslationConsent(hasApiKey: boolean): Promise<boolean> {
  if (isEdgeEdition()) {
    if (await hasExternalTranslationConsent(hasApiKey)) return true;
    if (!globalThis.confirm("允许 PageLingo 向你选择的翻译服务发送待译内容？内容可能包含隐私信息。" +
      (hasApiKey ? "若配置了 API Key，它会发给服务商用于认证。" : "") +
      "\n你可在 PageLingo 设置中撤销授权。")) return false;
    await browser.storage.local.set({ [EDGE_WEBSITE]: true, ...(hasApiKey ? { [EDGE_AUTH]: true } : {}) });
    return true;
  }
  return browser.permissions.request(externalTranslationPermissionSpec(hasApiKey));
}


function authenticationPermissionSpec(): FirefoxPermissionsWithDataCollection {
  return { data_collection: ["authenticationInfo"] };
}

export async function requestExternalAuthenticationConsent(): Promise<boolean> {
  if (isEdgeEdition()) {
    const data = await browser.storage.local.get(EDGE_AUTH);
    if (data[EDGE_AUTH] === true) return true;
    if (!globalThis.confirm("允许 PageLingo 把 API Key 发给你选择的服务商，以获取模型列表？")) return false;
    await browser.storage.local.set({ [EDGE_AUTH]: true });
    return true;
  }
  return browser.permissions.request(authenticationPermissionSpec());
}

export async function hasAnyEdgeExternalConsent(): Promise<boolean> {
  if (!isEdgeEdition()) return false;
  const data = await browser.storage.local.get([EDGE_WEBSITE, EDGE_AUTH]);
  return data[EDGE_WEBSITE] === true || data[EDGE_AUTH] === true;
}

export async function revokeEdgeExternalConsent(): Promise<void> {
  if (isEdgeEdition()) await browser.storage.local.remove([EDGE_WEBSITE, EDGE_AUTH]);
}
