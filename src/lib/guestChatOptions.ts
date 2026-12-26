import type { ModelId } from '../types';
import { isModelAllowedForTier } from '../types/commercial-types';

/** Guest chat is limited to the shared contract's guest models and no reasoning boosts. */
export function resolveGuestChatOptions(activeModel: ModelId, extendedThinking: boolean, guest: boolean): { activeModel: ModelId; extendedThinking: boolean } {
  if (!guest) return { activeModel, extendedThinking };
  return {
    activeModel: isModelAllowedForTier(activeModel, 'guest') ? activeModel : 'aira-fast',
    extendedThinking: false,
  };
}
