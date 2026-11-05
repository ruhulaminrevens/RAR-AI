import type { BrowserContext, Route } from '@playwright/test';
import { fail, MODELS, ok } from './fixtures';

interface Conv {
  id: string;
  title: string;
  revision: number;
  created_at: number;
  updated_at: number;
  busy?: boolean;
}

/**
 * Stateful in-test conversation server shared by several browser contexts, so
 * two "devices" observe each other's revisions. Mirrors the Worker contract
 * (CAS revisions, 409 BUSY while generating, opaque cursors) closely enough for UI tests.
 */
export class FakeServer {
  conversations = new Map<string, Conv>();
  clock = 1_000;
  failCursor = false;

  add(title: string): Conv {
    this.clock += 1;
    const id = `00000000-0000-4000-8000-${String(this.conversations.size + 1).padStart(12, '0')}`;
    const conv = { id, title, revision: 0, created_at: this.clock, updated_at: this.clock };
    this.conversations.set(id, conv);
    return conv;
  }

  private sorted(): Conv[] {
    return [...this.conversations.values()].sort(
      (a, b) => b.updated_at - a.updated_at || (a.id < b.id ? 1 : -1),
    );
  }

  private summary(c: Conv) {
    return {
      id: c.id,
      title: c.title,
      revision: c.revision,
      created_at: c.created_at,
      updated_at: c.updated_at,
    };
  }

  async install(context: BrowserContext): Promise<void> {
    await context.route('**/api/**', (route) => this.handle(route));
  }

  private async handle(route: Route): Promise<void> {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    if (path === '/api/v1/me') return ok(route, { owner: true, role: 'owner', display_name: 'Owner' });
    if (path === '/api/v1/settings')
      return ok(route, { theme: 'system', locale: 'bn', memory_enabled: true, revision: 0 });
    if (path === '/api/v1/models') return ok(route, MODELS);
    if (path === '/api/v1/conversations' && method === 'GET') {
      const query = url.searchParams.get('query') ?? '';
      const limit = Number(url.searchParams.get('limit') ?? '30');
      const cursor = url.searchParams.get('cursor');
      if (cursor && this.failCursor) {
        this.failCursor = false;
        return fail(route, 400, 'VALIDATION');
      }
      const all = this.sorted().filter((c) => c.title.includes(query));
      const start = cursor ? Number(cursor) : 0;
      const page = all.slice(start, start + limit);
      return ok(route, {
        items: page.map((c) => this.summary(c)),
        next_cursor: start + limit < all.length ? String(start + limit) : null,
      });
    }
    const match = /^\/api\/v1\/conversations\/([0-9a-f-]{36})$/.exec(path);
    if (match) {
      const conv = this.conversations.get(match[1] ?? '');
      if (!conv) return fail(route, 404, 'NOT_FOUND');
      if (method === 'GET')
        return ok(route, { conversation: this.summary(conv), turns: [], next_cursor: null });
      const body = req.postDataJSON() as { title?: string; expected_revision: number };
      if (body.expected_revision !== conv.revision) return fail(route, 409, 'REVISION_CONFLICT');
      if (method === 'PATCH') {
        this.clock += 1;
        conv.title = String(body.title).trim();
        conv.revision += 1;
        conv.updated_at = this.clock;
        return ok(route, this.summary(conv));
      }
      if (method === 'DELETE') {
        if (conv.busy) return fail(route, 409, 'BUSY', true);
        this.conversations.delete(conv.id);
        return ok(route, { deleted: true });
      }
    }
    return fail(route, 404, 'NOT_FOUND');
  }
}
