/** SSO Provider configuration API client for W13 Enterprise Admin.
 *
 * Provides typed hooks for configuring SAML/OIDC identity providers via the
 * enterprise admin API. These functions are framework-agnostic and can be
 * adapted to fetch, axios, or any HTTP client.
 */

import type {
  ConfigureSsoRequest,
  SsoProviderConfig,
  ApiEnvelope
} from '../types/enterprise-admin';

// ── API Client ────────────────────────────────────────────────────────────

/** Base path for enterprise admin API routes. */
const BASE_PATH = '/api/enterprise/sso';

/** Fetch a list of SSO provider configs for a workspace. */
export async function listSsoProviders(workspaceId: string): Promise<ApiEnvelope<SsoProviderConfig[]>> {
  const res = await fetch(`${BASE_PATH}?workspace_id=${encodeURIComponent(workspaceId)}`);
  if (!res.ok) {
    return { success: false, error: `HTTP ${res.status}: ${await res.text()}` };
  }
  return res.json();
}

/** Configure a new SSO provider (SAML or OIDC). */
export async function configureSsoProvider(
  workspaceId: string,
  config: ConfigureSsoRequest
): Promise<ApiEnvelope<SsoProviderConfig>> {
  const res = await fetch(BASE_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace_id: workspaceId, ...config })
  });
  if (!res.ok) {
    return { success: false, error: `HTTP ${res.status}: ${await res.text()}` };
  }
  return res.json();
}

/** Update an existing SSO provider configuration. */
export async function updateSsoProvider(
  providerId: string,
  updates: Partial<ConfigureSsoRequest>
): Promise<ApiEnvelope<SsoProviderConfig>> {
  const res = await fetch(`${BASE_PATH}/${providerId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates)
  });
  if (!res.ok) {
    return { success: false, error: `HTTP ${res.status}: ${await res.text()}` };
  }
  return res.json();
}

/** Disable an SSO provider (sets state to 'inactive'). */
export async function disableSsoProvider(providerId: string): Promise<ApiEnvelope<SsoProviderConfig>> {
  const res = await fetch(`${BASE_PATH}/${providerId}/disable`, { method: 'POST' });
  if (!res.ok) {
    return { success: false, error: `HTTP ${res.status}: ${await res.text()}` };
  }
  return res.json();
}

/** Enable an SSO provider (sets state to 'active'). */
export async function enableSsoProvider(providerId: string): Promise<ApiEnvelope<SsoProviderConfig>> {
  const res = await fetch(`${BASE_PATH}/${providerId}/enable`, { method: 'POST' });
  if (!res.ok) {
    return { success: false, error: `HTTP ${res.status}: ${await res.text()}` };
  }
  return res.json();
}

/** Delete an SSO provider configuration. */
export async function deleteSsoProvider(providerId: string): Promise<ApiEnvelope<null>> {
  const res = await fetch(`${BASE_PATH}/${providerId}`, { method: 'DELETE' });
  if (!res.ok) {
    return { success: false, error: `HTTP ${res.status}: ${await res.text()}` };
  }
  return { success: true, data: null };
}

// ── React Hooks ───────────────────────────────────────────────────────────

import { useState, useCallback } from 'react';

/** Hook for SSO provider CRUD operations with loading/error state. */
export function useSsoProvider(workspaceId: string) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clearError = useCallback(() => setError(null), []);

  const configure = useCallback(async (config: ConfigureSsoRequest) => {
    setLoading(true);
    setError(null);
    try {
      return await configureSsoProvider(workspaceId, config);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      setError(msg);
      return { success: false, error: msg } as ApiEnvelope<SsoProviderConfig>;
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  const update = useCallback(async (providerId: string, updates: Partial<ConfigureSsoRequest>) => {
    setLoading(true);
    setError(null);
    try {
      return await updateSsoProvider(providerId, updates);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      setError(msg);
      return { success: false, error: msg } as ApiEnvelope<SsoProviderConfig>;
    } finally {
      setLoading(false);
    }
  }, []);

  const disable = useCallback(async (providerId: string) => {
    setLoading(true);
    setError(null);
    try {
      return await disableSsoProvider(providerId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      setError(msg);
      return { success: false, error: msg } as ApiEnvelope<SsoProviderConfig>;
    } finally {
      setLoading(false);
    }
  }, []);

  const remove = useCallback(async (providerId: string) => {
    setLoading(true);
    setError(null);
    try {
      return await deleteSsoProvider(providerId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      setError(msg);
      return { success: false, error: msg } as ApiEnvelope<null>;
    } finally {
      setLoading(false);
    }
  }, []);

  return { loading, error, clearError, configure, update, disable, remove };
}
