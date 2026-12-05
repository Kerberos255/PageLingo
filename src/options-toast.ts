let toastTimer: number | null = null;

export function showOptionsToast(
  message: string,
  options: { timeout?: number; tone?: "info" | "error" } = {},
): void {
  const el = document.querySelector<HTMLElement>("#save-status");
  if (!el) return;
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
  el.textContent = message;
  if (options.tone === "error" && message) {
    el.dataset.tone = "error";
  } else {
    delete el.dataset.tone;
  }
  if (!message) return;
  const duration = options.timeout ?? (options.tone === "error" ? 5000 : 1800);
  toastTimer = window.setTimeout(() => {
    if (el.textContent === message) {
      el.textContent = "";
      delete el.dataset.tone;
    }
    toastTimer = null;
  }, duration);
}
