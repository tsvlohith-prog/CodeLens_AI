const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();

// Public backend base URL only. Never put API keys in frontend code.
// Set VITE_API_URL=same-origin when served behind FastAPI on the same origin.
export const API_BASE_URL =
  configuredApiUrl === 'same-origin'
    ? ''
    : (configuredApiUrl && configuredApiUrl.length > 0
        ? configuredApiUrl
        : 'http://127.0.0.1:8000'
      ).replace(/\/+$/, '');
