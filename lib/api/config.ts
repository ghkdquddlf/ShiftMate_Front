const DEFAULT_API_BASE_URL = "http://localhost:8081";
const OAUTH_CALLBACK_SUFFIX = "/auth/callback";

const removeTrailingSlashes = (value: string): string => value.replace(/\/+$/, "");

export const normalizeApiBaseUrl = (value?: string | null): string => {
  const trimmed = value?.trim();
  if (!trimmed) {
    return DEFAULT_API_BASE_URL;
  }

  const normalized = removeTrailingSlashes(trimmed);
  if (normalized.endsWith(OAUTH_CALLBACK_SUFFIX)) {
    return normalized.slice(0, -OAUTH_CALLBACK_SUFFIX.length);
  }

  return normalized;
};

export const API_BASE_URL = normalizeApiBaseUrl(process.env.NEXT_PUBLIC_API_URL);

export const resolveApiBaseUrl = (): string => {
  if (typeof window === "undefined") {
    return API_BASE_URL;
  }

  if (API_BASE_URL.startsWith("http://") || API_BASE_URL.startsWith("https://")) {
    return API_BASE_URL;
  }

  return `${window.location.origin}${API_BASE_URL}`;
};
