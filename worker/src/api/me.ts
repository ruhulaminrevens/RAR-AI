import type { MeDto } from '../../../shared/contracts/settings';
import { json } from '../http';
import type { RouteHandler } from './router';

/** GET /api/v1/me — sanitized bootstrap; never returns the JWT, sub, email or internal IDs. */
export const getMe: RouteHandler = () => {
  const me: MeDto = { owner: true, display_name: 'Owner' };
  return json(me);
};
