/**
 * Resolves opaque vault references (e.g., vault://company/wp/northstar-main)
 * to runtime-only credentials stored in environment variables.
 * Never persists or logs resolved secret values.
 */

export function normalizeVaultRefToEnvKey(vaultRef: string): string {
  const cleaned = vaultRef
    .replace(/^[a-z0-9+.-]+:\/\//i, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
  return `VAULT_SECRET_${cleaned}`;
}

export function isOpaqueVaultRef(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return /^(vault|1pw|op|aws-sm|gcp-sm):\/\/[a-zA-Z0-9._\-/]+$/i.test(trimmed);
}

export function resolveVaultSecret(vaultRef: string): string | null {
  if (!vaultRef || !isOpaqueVaultRef(vaultRef)) {
    return null;
  }
  const envKey = normalizeVaultRefToEnvKey(vaultRef);
  const val = process.env[envKey];
  return val && val.trim().length > 0 ? val.trim() : null;
}

export function describeVaultStatus(vaultRef: string): {
  hasRef: boolean;
  isValidRefFormat: boolean;
  envKeyHint: string;
  runtimeSecretConfigured: boolean;
} {
  const trimmed = vaultRef.trim();
  if (!trimmed) {
    return {
      hasRef: false,
      isValidRefFormat: false,
      envKeyHint: "",
      runtimeSecretConfigured: false,
    };
  }
  const valid = isOpaqueVaultRef(trimmed);
  const envKeyHint = valid ? normalizeVaultRefToEnvKey(trimmed) : "";
  const runtimeSecretConfigured = valid ? Boolean(resolveVaultSecret(trimmed)) : false;
  return {
    hasRef: true,
    isValidRefFormat: valid,
    envKeyHint,
    runtimeSecretConfigured,
  };
}
