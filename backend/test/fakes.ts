// In-memory stand-ins for Supabase (the PostgREST subset the backend uses) and Notion, on local ports.
// They let the tests run the real services without touching anyone's database or workspace.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';

type Row = Record<string, any>;

async function body(req: IncomingMessage): Promise<any> {
  let text = '';
  for await (const chunk of req) text += chunk;
  return text ? JSON.parse(text) : {};
}

function send(res: ServerResponse, status: number, data?: unknown) {
  res.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
  });
  res.end(data === undefined ? undefined : JSON.stringify(data));
}

async function listen(handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>) {
  const server = createServer((req, res) => { handler(req, res).catch((e) => send(res, 500, { message: String(e) })); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, close: () => { server.closeAllConnections(); server.close(); } };
}

export async function fakeSupabase(tables: Record<string, Row[]>) {
  let clock = Date.now();
  const stamp = () => new Date((clock += 1000)).toISOString();
  const server = await listen(async (req, res) => {
    const url = new URL(req.url!, 'http://x');
    const name = url.pathname.replace('/rest/v1/', '');
    const table = (tables[name] ??= []);
    const matches = (row: Row) => [...url.searchParams].every(([k, v]) => {
      if (v.startsWith('eq.')) return String(row[k]) === v.slice(3);
      if (v.startsWith('neq.')) return String(row[k]) !== v.slice(4);
      return true;
    });
    const single = (req.headers.accept ?? '').includes('pgrst.object');
    const reply = (rows: Row[], status = 200) => {
      if (!single) return send(res, status, rows);
      if (rows.length !== 1) return send(res, 406, { code: 'PGRST116', message: 'not a single row' });
      send(res, status, rows[0]);
    };

    if (req.method === 'GET') {
      let rows = table.filter(matches);
      const order = url.searchParams.get('order');
      if (order) {
        const [col, dir] = order.split('.');
        rows = rows.sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (dir === 'desc' ? -1 : 1));
      }
      const limit = url.searchParams.get('limit');
      return reply(limit ? rows.slice(0, Number(limit)) : rows);
    }
    if (req.method === 'POST') {
      const now = stamp();
      const row = { id: randomUUID(), created_at: now, synced_at: now, ...(await body(req)) };
      table.push(row);
      return reply([row], 201);
    }
    if (req.method === 'PATCH') {
      const patch = await body(req);
      const rows = table.filter(matches);
      rows.forEach((r) => Object.assign(r, patch));
      return reply(rows);
    }
    send(res, 405, { message: 'not supported' });
  });
  return { ...server, tables };
}

export interface FakePage { id: string; parent: string; title: string; archived: boolean }

export async function fakeNotion() {
  const pages: FakePage[] = [];
  const state = { failCreate: false, failArchive: false };
  const titleOf = (props: any) =>
    (Object.values(props ?? {}).find((p: any) => p.title) as any)?.title?.[0]?.text?.content ?? '';
  const asPage = (p: FakePage) => ({ object: 'page', id: p.id, archived: p.archived, in_trash: p.archived });
  const add = (parent: string, title: string) => {
    const page = { id: randomUUID(), parent, title, archived: false };
    pages.push(page);
    return page;
  };
  const server = await listen(async (req, res) => {
    const [, , kind, id, action] = new URL(req.url!, 'http://x').pathname.split('/');
    const data = await body(req);
    const error = (status: number, code: string) => send(res, status, { object: 'error', status, code, message: code });

    if (kind === 'databases') {
      if (action === 'query') {
        if (id === 'history') return error(404, 'object_not_found');   // a page, not a database
        const title = data.filter?.title?.equals;
        return send(res, 200, {
          object: 'list',
          results: pages.filter((p) => p.parent === id && p.title === title && !p.archived).map(asPage),
        });
      }
      if (req.method === 'POST') return send(res, 200, { object: 'database', id: randomUUID() });
      return send(res, 200, {
        object: 'database', id,
        properties: {
          Nome: { type: 'title' },
          Data: { type: 'date' },
          Status: { type: 'status', status: { options: [{ name: 'Not started' }] } },
        },
      });
    }
    if (kind === 'pages' && req.method === 'POST') {
      if (state.failCreate) return error(400, 'validation_error');
      return send(res, 200, asPage(add(data.parent.database_id ?? data.parent.page_id, titleOf(data.properties))));
    }
    const page = pages.find((p) => p.id === id);
    if (kind !== 'pages' || !page) return error(404, 'object_not_found');
    if (req.method === 'PATCH') {
      if (state.failArchive) return error(403, 'restricted_resource');
      page.archived = data.archived ?? page.archived;
    }
    send(res, 200, asPage(page));
  });
  const live = (parent: string) => pages.filter((p) => p.parent === parent && !p.archived);
  return { ...server, pages, state, add, live };
}

// Points the backend at the fakes. Must run before any src/ module is imported; dotenv never overrides
// variables that are already set, so a real .env stays out of the tests.
export function useFakes(supabaseUrl: string, notionUrl: string) {
  Object.assign(process.env, {
    GEMINI_API_KEY: 'fake', SUPABASE_URL: supabaseUrl, SUPABASE_PUBLISHABLE_KEY: 'fake', SUPABASE_SECRET_KEY: 'fake',
    NOTION_API_TOKEN: 'fake', NOTION_ROOT_PAGE_ID: 'root', NOTION_BASE_URL: notionUrl, NODE_ENV: 'test',
    HOST: '127.0.0.1', CORS_ORIGINS: 'http://localhost:5173',
  });
}
