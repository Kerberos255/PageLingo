import { localTranslationEngineLabel, isEdgeEdition } from "./shared/edition";
import { sendRuntimeMessage } from "./shared/runtime-message";
import {
  hasAnyEdgeExternalConsent,
  requestExternalAuthenticationConsent,
  requestExternalTranslationConsent,
  revokeEdgeExternalConsent,
} from "./shared/data-consent";
import { showOptionsToast } from "./options-toast";
import {
  BUILTIN_GOOGLE_ENGINE_ID,
  BUILTIN_MICROSOFT_ENGINE_ID,
  LOCAL_TRANSLATION_ENGINE_ID,
  OPENCODE_GO_BASE_URL,
  isBuiltinFreeEngineId,
  isLlmEngineType,
  type ExternalTranslationEngineType,
  type TranslationEngineConfig,
} from "./shared/translation-engine-settings";

interface EngineView {
  id: string;
  name: string;
  type: ExternalTranslationEngineType;
  enabled: boolean;
  baseUrl?: string;
  model: string;
  region?: string;
  prompt?: string;
  headersJson?: string;
  bodyJson?: string;
  responsePath?: string;
  hasApiKey: boolean;
  disableThinking?: boolean;
}

interface EngineUiState {
  activeEngineId: string;
  engines: EngineView[];
}

interface ModelInfo {
  id: string;
  name?: string | undefined;
  ownedBy?: string | undefined;
  contextWindow?: number | undefined;
  maxOutputTokens?: number | undefined;
}

interface EngineResponse {
  ok?: boolean;
  state?: EngineUiState;
  preview?: string;
  models?: ModelInfo[];
  error?: string;
}

interface EnginePreset {
  name: string;
  baseUrl: string;
  model?: string;
  bodyJson?: string;
  headersJson?: string;
  responsePath?: string;
}

const PRESETS: Record<ExternalTranslationEngineType, EnginePreset> = {
  microsoft: { name: "Microsoft Translator", baseUrl: "https://api.cognitive.microsofttranslator.com" },
  google: { name: "Google Cloud Translation", baseUrl: "https://translation.googleapis.com/language/translate/v2" },
  deepl: { name: "DeepL API", baseUrl: "https://api.deepl.com/v2" },
  libretranslate: { name: "LibreTranslate", baseUrl: "https://libretranslate.com" },
  openai: { name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "" },
  anthropic: { name: "Anthropic (Claude)", baseUrl: "https://api.anthropic.com/v1", model: "" },
  gemini: { name: "Gemini API", baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "" },
  deepseek: { name: "DeepSeek", baseUrl: "https://api.deepseek.com", model: "" },
  xai: { name: "xAI (Grok)", baseUrl: "https://api.x.ai/v1", model: "" },
  openrouter: { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "" },
  "opencode-go": { name: "OpenCode Go", baseUrl: OPENCODE_GO_BASE_URL, model: "" },
  groq: { name: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "" },
  mistral: { name: "Mistral", baseUrl: "https://api.mistral.ai/v1", model: "" },
  dashscope: { name: "通义千问", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "" },
  moonshot: { name: "Moonshot (Kimi)", baseUrl: "https://api.moonshot.cn/v1", model: "" },
  zhipu: { name: "智谱 GLM", baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "" },
  siliconflow: { name: "硅基流动", baseUrl: "https://api.siliconflow.cn/v1", model: "" },
  volcengine: { name: "火山方舟", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", model: "" },
  ollama: { name: "Ollama (本地)", baseUrl: "http://127.0.0.1:11434/v1", model: "" },
  "openai-compatible": { name: "OpenAI Compatible", baseUrl: "", model: "" },
  "custom-rest": {
    name: "Custom REST",
    baseUrl: "",
    headersJson: "{\n  \"Authorization\": \"Bearer {{apiKey}}\"\n}",
    bodyJson: "{\n  \"text\": \"{{html}}\",\n  \"source\": \"{{source}}\",\n  \"target\": \"{{target}}\"\n}",
    responsePath: "data.translatedText",
  },
};

const TYPE_LABELS: Record<ExternalTranslationEngineType, string> = {
  microsoft: "Microsoft Translator",
  google: "Google Cloud Translation",
  deepl: "DeepL API",
  libretranslate: "LibreTranslate",
  openai: "OpenAI (GPT)",
  anthropic: "Anthropic (Claude)",
  gemini: "Gemini API",
  deepseek: "DeepSeek",
  xai: "xAI (Grok)",
  openrouter: "OpenRouter",
  "opencode-go": "OpenCode Go",
  groq: "Groq",
  mistral: "Mistral",
  dashscope: "通义千问",
  moonshot: "Moonshot (Kimi)",
  zhipu: "智谱 GLM",
  siliconflow: "硅基流动",
  volcengine: "火山方舟",
  ollama: "Ollama",
  "openai-compatible": "OpenAI Compatible",
  "custom-rest": "自定义 REST",
};

const activeSelect = document.querySelector<HTMLSelectElement>("#active-engine-select");
const activeConsentButton = document.querySelector<HTMLButtonElement>("#active-engine-consent");
const engineList = document.querySelector<HTMLElement>("#translation-engine-list");
const engineFormCard = document.querySelector<HTMLElement>("#engine-form-card");
const engineFormTitle = document.querySelector<HTMLElement>("#engine-form-title");
const engineFormSubtitle = document.querySelector<HTMLElement>("#engine-form-subtitle");
const typeSelect = document.querySelector<HTMLSelectElement>("#engine-type");
const nameInput = document.querySelector<HTMLInputElement>("#engine-name");
const baseUrlInput = document.querySelector<HTMLInputElement>("#engine-base-url");
const apiKeyInput = document.querySelector<HTMLInputElement>("#engine-api-key");
const modelInput = document.querySelector<HTMLInputElement>("#engine-model");
const regionInput = document.querySelector<HTMLInputElement>("#engine-region");
const disableThinkingInput = document.querySelector<HTMLInputElement>("#engine-disable-thinking");
const promptInput = document.querySelector<HTMLTextAreaElement>("#engine-prompt");
const headersInput = document.querySelector<HTMLTextAreaElement>("#engine-headers-json");
const bodyInput = document.querySelector<HTMLTextAreaElement>("#engine-body-json");
const responsePathInput = document.querySelector<HTMLInputElement>("#engine-response-path");
const cancelEditButton = document.querySelector<HTMLButtonElement>("#cancel-edit-engine");
const testButton = document.querySelector<HTMLButtonElement>("#test-translation-engine");
const addButton = document.querySelector<HTMLButtonElement>("#add-translation-engine");
const conditionalFields = Array.from(document.querySelectorAll<HTMLElement>("[data-engine-field]"));
const getModelsButton = document.querySelector<HTMLButtonElement>("#get-engine-models");
const modelPickerDialog = document.querySelector<HTMLDialogElement>("#model-picker-dialog");
const modelPickerCount = document.querySelector<HTMLElement>("#model-picker-count");
const modelPickerSearch = document.querySelector<HTMLInputElement>("#model-picker-search");
const modelPickerList = document.querySelector<HTMLElement>("#model-picker-list");
const modelPickerEmpty = document.querySelector<HTMLElement>("#model-picker-empty");
const refreshModelPickerButton = document.querySelector<HTMLButtonElement>("#refresh-model-picker");
const cancelModelPickerButton = document.querySelector<HTMLButtonElement>("#cancel-model-picker");
const closeModelPickerButton = document.querySelector<HTMLButtonElement>("#close-model-picker");
const selectModelPickerButton = document.querySelector<HTMLButtonElement>("#select-model-picker");

let engineState: EngineUiState = { activeEngineId: LOCAL_TRANSLATION_ENGINE_ID, engines: [] };
let editingEngineId: string | null = null;
let editingEngineHasApiKey = false;
let modelPickerModels: ModelInfo[] = [];
let selectedPickerModel = "";
let modelPickerLoading = false;
let modelPickerError = "";

function notify(message: string, timeout = 2200, isError = false): void {
  showOptionsToast(message, { timeout, tone: isError ? "error" : "info" });
}

function currentType(): ExternalTranslationEngineType {
  const value = typeSelect?.value as ExternalTranslationEngineType | undefined;
  return value && value in PRESETS ? value : "microsoft";
}

function supportsModelDiscovery(type: ExternalTranslationEngineType): boolean {
  return isLlmEngineType(type);
}

function updateConditionalFields(): void {
  const type = currentType();
  const llm = isLlmEngineType(type);
  for (const field of conditionalFields) {
    const kind = field.dataset.engineField;
    const visible = kind === "model" ? llm || type === "custom-rest"
      : kind === "prompt" || kind === "llm" ? llm
        : kind === "region" ? type === "microsoft"
          : kind === "custom" ? type === "custom-rest"
            : true;
    field.hidden = !visible;
  }
  if (getModelsButton) getModelsButton.hidden = !supportsModelDiscovery(type);
}

function syncEngineFormChrome(): void {
  const editing = editingEngineId !== null;
  if (engineFormTitle) engineFormTitle.textContent = editing ? "编辑外部翻译引擎" : "添加外部翻译引擎";
  if (engineFormSubtitle) {
    engineFormSubtitle.textContent = editing
      ? (editingEngineHasApiKey ? "修改参数后点击保存；API Key 留空则保持原有密钥不变。" : "修改参数后点击保存。")
      : "选择服务后填写连接信息。";
  }
  if (apiKeyInput) {
    apiKeyInput.placeholder = editing && editingEngineHasApiKey ? "留空则保持原有 API Key 不变" : "";
  }
  if (cancelEditButton) cancelEditButton.hidden = !editing;
  if (addButton && !addButton.disabled) {
    addButton.textContent = editing ? "保存修改" : "添加引擎";
  }
}

function applyPreset(): void {
  const preset = PRESETS[currentType()];
  if (nameInput) nameInput.value = preset.name;
  if (baseUrlInput) baseUrlInput.value = preset.baseUrl;
  if (modelInput) modelInput.value = preset.model ?? "";
  if (regionInput) regionInput.value = "";
  if (disableThinkingInput) disableThinkingInput.checked = true;
  if (promptInput) promptInput.value = "";
  if (headersInput) headersInput.value = preset.headersJson ?? "";
  if (bodyInput) bodyInput.value = preset.bodyJson ?? "";
  if (responsePathInput) responsePathInput.value = preset.responsePath ?? "";
  if (apiKeyInput) apiKeyInput.value = "";
  updateConditionalFields();
}

function exitEditMode(): void {
  editingEngineId = null;
  editingEngineHasApiKey = false;
  applyPreset();
  syncEngineFormChrome();
}

function startEditingEngine(engine: EngineView): void {
  editingEngineId = engine.id;
  editingEngineHasApiKey = engine.hasApiKey;
  if (typeSelect) typeSelect.value = engine.type;
  updateConditionalFields();
  if (nameInput) nameInput.value = engine.name;
  if (baseUrlInput) baseUrlInput.value = engine.baseUrl ?? PRESETS[engine.type]?.baseUrl ?? "";
  if (apiKeyInput) apiKeyInput.value = "";
  if (modelInput) modelInput.value = engine.model ?? "";
  if (regionInput) regionInput.value = engine.region ?? "";
  if (disableThinkingInput) disableThinkingInput.checked = engine.disableThinking !== false;
  if (promptInput) promptInput.value = engine.prompt ?? "";
  if (headersInput) headersInput.value = engine.headersJson ?? "";
  if (bodyInput) bodyInput.value = engine.bodyJson ?? "";
  if (responsePathInput) responsePathInput.value = engine.responsePath ?? "";
  syncEngineFormChrome();
  engineFormCard?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  nameInput?.focus();
}

function collectConfig(): TranslationEngineConfig & { keepExistingApiKey?: boolean } {
  const name = nameInput?.value.trim() ?? "";
  if (!name) throw new Error("请填写引擎名称");
  const type = currentType();
  const apiKey = apiKeyInput?.value.trim() ?? "";
  const config: TranslationEngineConfig & { keepExistingApiKey?: boolean } = {
    id: editingEngineId ?? `engine-${crypto.randomUUID()}`,
    name,
    type,
    enabled: true,
    baseUrl: baseUrlInput?.value.trim() ?? "",
    apiKey,
    model: modelInput?.value.trim() ?? "",
    region: regionInput?.value.trim() ?? "",
    prompt: promptInput?.value.trim() ?? "",
    headersJson: headersInput?.value.trim() ?? "",
    bodyJson: bodyInput?.value.trim() ?? "",
    responsePath: responsePathInput?.value.trim() ?? "",
  };
  if (editingEngineId && !apiKey && editingEngineHasApiKey) {
    config.keepExistingApiKey = true;
  }
  if (isLlmEngineType(type)) {
    config.disableThinking = disableThinkingInput?.checked !== false;
  }
  return config;
}

function renderActiveSelect(): void {
  if (!activeSelect) return;
  activeSelect.replaceChildren();
  const builtins: Array<{ id: string; label: string }> = [
    { id: LOCAL_TRANSLATION_ENGINE_ID, label: localTranslationEngineLabel },
    { id: BUILTIN_MICROSOFT_ENGINE_ID, label: "微软翻译" },
    { id: BUILTIN_GOOGLE_ENGINE_ID, label: "Google 翻译" },
  ];
  for (const item of builtins) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.label;
    activeSelect.append(option);
  }
  for (const engine of engineState.engines.filter((item) => item.enabled)) {
    const option = document.createElement("option");
    option.value = engine.id;
    option.textContent = `${engine.name} · ${TYPE_LABELS[engine.type]}`;
    activeSelect.append(option);
  }
  activeSelect.value = engineState.activeEngineId;
  if (activeSelect.value !== engineState.activeEngineId) activeSelect.value = LOCAL_TRANSLATION_ENGINE_ID;
  if (activeConsentButton) activeConsentButton.hidden = !isBuiltinFreeEngineId(activeSelect.value);
}

function renderEngineList(): void {
  if (!engineList) return;
  engineList.replaceChildren();
  if (engineState.engines.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "暂无外部翻译引擎";
    engineList.append(empty);
    return;
  }
  for (const engine of engineState.engines) {
    const row = document.createElement("div");
    row.className = "engine-item";
    const copy = document.createElement("div");
    copy.className = "engine-copy";
    const title = document.createElement("strong");
    title.textContent = engine.name;
    const detail = document.createElement("small");
    const model = engine.model ? ` · ${engine.model}` : "";
    const keyState = engine.hasApiKey ? " · Key 已配置" : "";
    const speedMode = isLlmEngineType(engine.type) && engine.disableThinking === false ? " · 思考模式" : "";
    detail.textContent = `${TYPE_LABELS[engine.type]}${model}${keyState}${speedMode}`;
    copy.append(title, detail);

    const badge = document.createElement("span");
    badge.className = `engine-state ${engine.enabled ? "enabled" : ""}`;
    badge.textContent = engineState.activeEngineId === engine.id ? "当前" : engine.enabled ? "已启用" : "已停用";

    const actions = document.createElement("div");
    actions.className = "engine-actions";
    if (engine.enabled && engineState.activeEngineId !== engine.id) {
      const use = document.createElement("button");
      use.type = "button";
      use.textContent = "使用";
      use.addEventListener("click", () => void setActive(engine.id));
      actions.append(use);
    } else if (engine.enabled && engineState.activeEngineId === engine.id) {
      const consent = document.createElement("button");
      consent.type = "button";
      consent.textContent = "数据权限";
      consent.title = "查看或重新请求此外部引擎所需的数据传输权限";
      consent.addEventListener("click", () => void requestExternalTranslationConsent(engine.hasApiKey)
        .then((granted) => notify(granted ? "外部翻译数据权限已授权" : "未授予外部翻译数据权限", 4000, !granted))
        .catch((error) => notify(error instanceof Error ? error.message : String(error), 5000, true)));
      actions.append(consent);
    }
    const edit = document.createElement("button");
    edit.type = "button";
    edit.textContent = "编辑";
    edit.addEventListener("click", () => startEditingEngine(engine));
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.textContent = engine.enabled ? "停用" : "启用";
    toggle.addEventListener("click", () => void setEnabled(engine.id, !engine.enabled));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "danger";
    remove.textContent = "删除";
    remove.addEventListener("click", () => void removeEngine(engine));
    actions.append(edit, toggle, remove);
    row.append(copy, badge, actions);
    engineList.append(row);
  }
}

function applyState(state: EngineUiState): void {
  engineState = state;
  if (editingEngineId && !state.engines.some((item) => item.id === editingEngineId)) {
    exitEditMode();
  }
  renderActiveSelect();
  renderEngineList();
}

async function requestState(message: Record<string, unknown>): Promise<void> {
  const response = await sendRuntimeMessage<EngineResponse>(message);
  if (!response?.ok || !response.state) throw new Error(response?.error ?? "翻译引擎操作失败");
  applyState(response.state);
}

async function setActive(id: string): Promise<void> {
  try {
    if (id !== LOCAL_TRANSLATION_ENGINE_ID) {
      const builtinFree = isBuiltinFreeEngineId(id);
      const engine = builtinFree ? null : engineState.engines.find((item) => item.id === id);
      if (!builtinFree && !engine) throw new Error("找不到翻译引擎");
      const granted = await requestExternalTranslationConsent(Boolean(engine?.hasApiKey));
      if (!granted) {
        renderActiveSelect();
        throw new Error("未授权向外部翻译服务发送网页内容");
      }
    }
    await requestState({ type: "set-active-translation-engine", id });
    notify(
      id === LOCAL_TRANSLATION_ENGINE_ID
        ? `已切换到 ${localTranslationEngineLabel}`
        : id === BUILTIN_MICROSOFT_ENGINE_ID
          ? "已切换到微软翻译"
          : id === BUILTIN_GOOGLE_ENGINE_ID
            ? "已切换到 Google 翻译"
            : "翻译引擎已切换",
    );
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), 5000, true);
  }
}

async function setEnabled(id: string, enabled: boolean): Promise<void> {
  try {
    await requestState({ type: "set-translation-engine-enabled", id, enabled });
    notify(enabled ? "外部翻译引擎已启用" : "外部翻译引擎已停用");
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), 5000, true);
  }
}

async function removeEngine(engine: EngineView): Promise<void> {
  if (!window.confirm(`确定要删除外部翻译引擎「${engine.name}」吗？此操作无法撤销。`)) return;
  try {
    await requestState({ type: "delete-translation-engine", id: engine.id });
    if (editingEngineId === engine.id) exitEditMode();
    notify(`已删除外部翻译引擎「${engine.name}」`);
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), 5000, true);
  }
}

function syncModelPickerSelection(): void {
  if (!modelPickerList || !selectModelPickerButton) return;
  for (const row of Array.from(modelPickerList.querySelectorAll<HTMLElement>(".model-picker-item"))) {
    const radio = row.querySelector<HTMLInputElement>("input[type='radio']");
    row.classList.toggle("selected", Boolean(radio && radio.value === selectedPickerModel));
  }
  selectModelPickerButton.disabled = !selectedPickerModel;
}

function renderModelPicker(): void {
  if (!modelPickerList || !modelPickerCount || !modelPickerEmpty || !selectModelPickerButton) return;
  const query = modelPickerSearch?.value.trim().toLocaleLowerCase() ?? "";
  const filtered = query
    ? modelPickerModels.filter((model) =>
        model.id.toLocaleLowerCase().includes(query)
        || model.name?.toLocaleLowerCase().includes(query)
        || model.ownedBy?.toLocaleLowerCase().includes(query),
      )
    : modelPickerModels;

  modelPickerCount.textContent = modelPickerLoading
    ? "正在获取模型…"
    : modelPickerError
      ? "获取失败"
      : query
        ? `已加载 ${modelPickerModels.length} 个 · 显示 ${filtered.length} 个`
        : `已加载 ${modelPickerModels.length} 个`;
  modelPickerList.replaceChildren();

  for (const model of filtered) {
    const row = document.createElement("label");
    row.className = `model-picker-item${selectedPickerModel === model.id ? " selected" : ""}`;
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "pagelingo-model-picker";
    radio.value = model.id;
    radio.checked = selectedPickerModel === model.id;
    const copy = document.createElement("span");
    copy.className = "model-picker-item-copy";
    const title = document.createElement("strong");
    title.textContent = model.name || model.id;
    const idLine = document.createElement("small");
    idLine.textContent = model.name && model.name !== model.id ? model.id : (model.ownedBy ? `提供方：${model.ownedBy}` : "可用模型");
    copy.append(title, idLine);
    if (model.contextWindow || model.maxOutputTokens) {
      const details = document.createElement("small");
      const parts: string[] = [];
      if (model.contextWindow) parts.push(`上下文 ${model.contextWindow.toLocaleString()}`);
      if (model.maxOutputTokens) parts.push(`最大输出 ${model.maxOutputTokens.toLocaleString()}`);
      details.textContent = parts.join(" · ");
      copy.append(details);
    }
    row.append(radio, copy);
    if (model.id === modelInput?.value.trim()) {
      const current = document.createElement("span");
      current.className = "model-picker-current";
      current.textContent = "当前";
      row.append(current);
    }
    radio.addEventListener("change", () => {
      selectedPickerModel = model.id;
      syncModelPickerSelection();
    });
    modelPickerList.append(row);
  }

  modelPickerEmpty.hidden = modelPickerLoading || filtered.length > 0;
  if (!modelPickerLoading && filtered.length === 0) {
    modelPickerEmpty.textContent = modelPickerError || (query ? "没有匹配的模型" : "没有可用模型");
  }
  selectModelPickerButton.disabled = !selectedPickerModel;
  if (refreshModelPickerButton) refreshModelPickerButton.disabled = modelPickerLoading;
}

async function loadModelPickerModels(): Promise<void> {
  if (!modelPickerDialog) return;
  modelPickerLoading = true;
  modelPickerError = "";
  modelPickerModels = [];
  selectedPickerModel = modelInput?.value.trim() ?? "";
  if (modelPickerSearch) modelPickerSearch.value = "";
  renderModelPicker();
  try {
    const config = collectConfig();
    if (!supportsModelDiscovery(config.type)) throw new Error("当前类型不支持自动获取模型");
    if (config.apiKey || config.keepExistingApiKey) {
      const granted = await requestExternalAuthenticationConsent();
      if (!granted) throw new Error("未授权向模型服务发送 API Key");
    }
    const response = await sendRuntimeMessage<EngineResponse>({ type: "list-translation-models", config });
    if (!response?.ok || !Array.isArray(response.models)) throw new Error(response?.error ?? "获取模型失败");
    modelPickerModels = response.models;
    if (!modelPickerModels.some((model) => model.id === selectedPickerModel)) selectedPickerModel = "";
  } catch (error) {
    modelPickerModels = [];
    modelPickerError = error instanceof Error ? error.message : String(error);
  } finally {
    modelPickerLoading = false;
    renderModelPicker();
  }
}

function openModelPicker(): void {
  if (!modelPickerDialog || !supportsModelDiscovery(currentType())) return;
  if (!modelPickerDialog.open) modelPickerDialog.showModal();
  void loadModelPickerModels();
}

function closeModelPicker(): void {
  modelPickerDialog?.close();
}

function chooseModelPicker(): void {
  if (!selectedPickerModel || !modelInput) return;
  modelInput.value = selectedPickerModel;
  closeModelPicker();
  notify(`已选择模型 · ${selectedPickerModel}`);
}

async function testConfig(): Promise<void> {
  if (!testButton) return;
  testButton.disabled = true;
  testButton.textContent = "测试中…";
  try {
    const config = collectConfig();
    if (isLlmEngineType(config.type) && !config.model) {
      throw new Error("请先点击「获取模型」选择模型，或手动填写模型 ID");
    }
    const granted = await requestExternalTranslationConsent(Boolean(config.apiKey || config.keepExistingApiKey));
    if (!granted) throw new Error("未授权向外部翻译服务发送测试内容");
    const response = await sendRuntimeMessage<EngineResponse>({ type: "test-translation-engine", config });
    if (!response?.ok) throw new Error(response?.error ?? "连接测试失败");
    notify(`测试成功 · ${response.preview ?? "翻译服务可用"}`, 5000);
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), 6000, true);
  } finally {
    testButton.disabled = false;
    testButton.textContent = "测试连接";
  }
}

async function saveConfig(): Promise<void> {
  if (!addButton) return;
  const wasEditing = editingEngineId !== null;
  addButton.disabled = true;
  addButton.textContent = wasEditing ? "保存中…" : "添加中…";
  try {
    const config = collectConfig();
    if (isLlmEngineType(config.type) && !config.model) {
      throw new Error("请先点击「获取模型」选择模型，或手动填写模型 ID");
    }
    await requestState({ type: "save-translation-engine", config });
    if (wasEditing) {
      exitEditMode();
      notify(`${config.name} 已更新`);
    } else {
      if (apiKeyInput) apiKeyInput.value = "";
      notify(`${config.name} 已添加`);
    }
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), 6000, true);
  } finally {
    addButton.disabled = false;
    syncEngineFormChrome();
  }
}

async function refreshTranslationEngines(): Promise<void> {
  const response = await sendRuntimeMessage<EngineResponse>({ type: "get-translation-engines" });
  if (!response?.ok || !response.state) throw new Error(response?.error ?? "无法读取外部翻译引擎");
  applyState(response.state);
}

export async function initializeTranslationEngines(): Promise<void> {
  if (isEdgeEdition()) {
    const revoke = document.querySelector<HTMLButtonElement>("#edge-revoke-consent");
    if (revoke) {
      const syncRevokeVisibility = async () => {
        revoke.hidden = !(await hasAnyEdgeExternalConsent());
      };
      await syncRevokeVisibility();
      revoke.addEventListener("click", () => void revokeEdgeExternalConsent()
        .then(() => syncRevokeVisibility())
        .then(() => setActive(LOCAL_TRANSLATION_ENGINE_ID))
        .catch((error) => notify(String(error), 5000, true)));
      browser.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== "local") return;
        if (changes.edgeConsentWebsiteContent || changes.edgeConsentAuthenticationInfo) {
          void syncRevokeVisibility().catch(() => {});
        }
      });
    }
  }
  typeSelect?.addEventListener("change", () => {
    if (!editingEngineId) applyPreset();
    else updateConditionalFields();
  });
  cancelEditButton?.addEventListener("click", exitEditMode);
  getModelsButton?.addEventListener("click", openModelPicker);
  refreshModelPickerButton?.addEventListener("click", () => void loadModelPickerModels());
  cancelModelPickerButton?.addEventListener("click", closeModelPicker);
  closeModelPickerButton?.addEventListener("click", closeModelPicker);
  selectModelPickerButton?.addEventListener("click", chooseModelPicker);
  modelPickerSearch?.addEventListener("input", renderModelPicker);
  modelPickerDialog?.addEventListener("click", (event) => {
    if (event.target === modelPickerDialog) closeModelPicker();
  });
  activeSelect?.addEventListener("change", () => void setActive(activeSelect.value));
  activeConsentButton?.addEventListener("click", () => {
    void requestExternalTranslationConsent(false)
      .then((granted) => notify(granted ? "外部翻译数据权限已授权" : "未授予外部翻译数据权限", 4000, !granted))
      .catch((error) => notify(error instanceof Error ? error.message : String(error), 5000, true));
  });
  testButton?.addEventListener("click", () => void testConfig());
  addButton?.addEventListener("click", () => void saveConfig());
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes.activeTranslationEngineId || changes.translationEngines) {
      void refreshTranslationEngines().catch(() => {});
    }
  });
  applyPreset();
  syncEngineFormChrome();
  await refreshTranslationEngines();
}
