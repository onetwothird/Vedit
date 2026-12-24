// The AI key where there is no Credential Manager (the website, the browser demo): in memory only, so it is gone when
// the tab is closed or reloaded. Never written to any storage, never logged.

export const aiKeys = new Map<string, string>();

/** Signed out, or another account: the key was the person's, not the browser's. */
export const forgetAiKeys = (): void => aiKeys.clear();
