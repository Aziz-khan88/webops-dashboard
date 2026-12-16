const SECRET_COLUMN_REGEX =
  /pass(word|phrase)?|secret|token|api[-_ ]?key|private[-_ ]?key|credential|auth[-_ ]?header|session[-_ ]?url/i;

const SECRET_KEY_REGEX =
  /^(password|passphrase|secret|token|apiKey|api_key|privateKey|private_key|credential|authHeader|auth_header|sessionUrl|session_url|passwordHash|password_hash|accessToken|refreshToken)$/i;

export function isSecretColumnName(header: string): boolean {
  const normalized = header.trim();
  if (!normalized) return false;
  // Allow opaque vault reference columns (e.g. human_vault_ref, vault_ref)
  if (/vault[-_ ]?ref/i.test(normalized) || /credential[-_ ]?ref/i.test(normalized)) {
    return false;
  }
  return SECRET_COLUMN_REGEX.test(normalized);
}

export function redactSecrets<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return value
      .replace(/(bearer\s+)[a-z0-9\-._~+/]+=*/gi, "$1[REDACTED]")
      .replace(/((?:token|secret|password|apikey|api_key)=)[^\s&]+/gi, "$1[REDACTED]") as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item)) as T;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_REGEX.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactSecrets(v);
      }
    }
    return out as T;
  }
  return value;
}
