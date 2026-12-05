import { handleBackendMessage, initializeBrowserControls, initializeTranslationBackend } from "./background";

initializeBrowserControls();
void initializeTranslationBackend();
browser.runtime.onMessage.addListener(handleBackendMessage);
