const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();

// Public backend base URL only. Never put API keys in frontend code.
export const API_BASE_URL = (
  configuredApiUrl && configuredApiUrl.length > 0
    ? configuredApiUrl
    : 'http://127.0.0.1:8000'
).replace(/\/+$/, '');
