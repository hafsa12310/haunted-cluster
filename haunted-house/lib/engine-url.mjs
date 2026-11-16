// Pure, dependency-free so next.config.mjs can import it before Next loads.
const VAR_NAME = 'NEXT_PUBLIC_ENGINE_URL';

/**
 * Validates the Engine URL: only an absolute http: or https: URL with a host is
 * accepted. Trailing slashes are stripped. Throws an Error naming the variable.
 * @param {string | undefined} raw
 * @returns {string}
 */
export function parseEngineUrl(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error(`${VAR_NAME} is missing or empty. Set it to an absolute http or https URL, for example http://localhost:4000.`);
  }
  const value = raw.trim();
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${VAR_NAME} is not a valid absolute URL: "${value}". Use an http or https URL, for example http://localhost:4000.`);
  }
  const hasAuthority = /^https?:\/\//i.test(value);
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !hasAuthority || parsed.hostname === '') {
    throw new Error(`${VAR_NAME} must be an absolute http or https URL with a host, got "${value}".`);
  }
  return value.replace(/\/+$/, '');
}
