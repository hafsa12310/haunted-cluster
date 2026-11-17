// One-shot REST reads from the engine. Requirements: 1.9, 1.10.
import type { ClusterSnapshot } from '@haunted-cluster/shared';
import { parseSnapshot } from '../state/validate';

/**
 * Exactly one GET <engineUrl>/api/snapshot. A 503 (no snapshot yet) returns null silently.
 * Any other failure logs one warning and returns null.
 */
export async function fetchSnapshot(fetchImpl: typeof fetch, engineUrl: string): Promise<ClusterSnapshot | null> {
  const url = `${engineUrl.replace(/\/+$/, '')}/api/snapshot`;
  try {
    const response = await fetchImpl(url, { method: 'GET' });
    if (response.status === 503) return null;
    if (!response.ok) {
      console.warn(`haunted-house: snapshot request failed (${response.status})`);
      return null;
    }
    const snapshot = parseSnapshot(await response.json());
    if (snapshot === null) {
      console.warn('haunted-house: snapshot response was invalid');
    }
    return snapshot;
  } catch (error) {
    console.warn('haunted-house: snapshot request failed', error);
    return null;
  }
}
