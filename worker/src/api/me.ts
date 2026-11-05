import type { MeDto } from '../../../shared/contracts/settings';
import { json } from '../http';
import type { RouteHandler } from './router';

/** GET /api/v1/me — sanitized bootstrap; never returns the JWT, sub, email or internal IDs. */
export const getMe: RouteHandler = ({ role, displayName }) => {
  const owner = role === 'owner';
  const me: MeDto = { owner, role, display_name: displayName || (owner ? 'Owner' : '') };
  return json(me);
};
