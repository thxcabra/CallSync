import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeNotion, fakeSupabase, useFakes } from './fakes.js';

const db = await fakeSupabase({});
const notion = await fakeNotion();
useFakes(db.url, notion.url);
const { syncToNotion, getNotionPreview } = await import('../src/services/notion.js');
after(() => { db.close(); notion.close(); });

const task = (description: string) => ({ description });

beforeEach(() => {
  notion.pages.length = 0;
  Object.assign(notion.state, { failCreate: false, failArchive: false });
  for (const k of Object.keys(db.tables)) delete db.tables[k];
  Object.assign(db.tables, {
    projects: [{
      id: 'p1', name: 'Projeto', client_name: 'Cliente', team: {}, notion_page_id: 'page',
      notion_kanban_db_id: 'kanban', notion_calendar_db_id: 'calendar', notion_history_page_id: 'history',
    }],
    calls: [
      { id: 'c1', project_id: 'p1', title: 'Semanal', call_date: '2026-12-01T12:00:00Z' },
      { id: 'c2', project_id: 'p1', title: 'Semanal', call_date: '2026-12-01T12:00:00Z' },
    ],
    call_analyses: [
      { id: 'a1', call_id: 'c1', status: 'done', created_at: '2026-12-01', summary: 'x', tasks: [task('Enviar relatório'), task('Revisar posts')] },
      { id: 'a2', call_id: 'c2', status: 'done', created_at: '2026-12-01', summary: 'y', tasks: [task('Enviar relatório')] },
    ],
    notion_call_syncs: [],
  });
});

test('never archives pages CallSync did not create, even with the same title', async () => {
  notion.add('kanban', 'Enviar relatório');
  const card = notion.pages[0];
  await syncToNotion('c1', 'all');
  await syncToNotion('c1', 'all');
  assert.equal(card.archived, false);
});

test("one call's sync leaves another call's pages alone", async () => {
  await syncToNotion('c1', 'all');
  const mine = notion.pages.map((p) => p.id);
  await syncToNotion('c2', 'all');
  assert.ok(notion.pages.filter((p) => mine.includes(p.id)).every((p) => !p.archived));
});

test('re-syncing replaces every item instead of duplicating it', async () => {
  await syncToNotion('c1', 'all');
  const result = await syncToNotion('c1', 'all');
  assert.equal(result.partial, false);
  assert.equal(notion.live('kanban').length, 2);
  assert.equal(notion.live('calendar').length, 1);
  assert.equal(notion.live('history').length, 1);
});

test('a partial sync does not make CallSync forget the other items', async () => {
  await syncToNotion('c1', 'all');
  await syncToNotion('c1', ['task-0']);
  const { items } = await getNotionPreview('c1');
  assert.ok(items.every((i) => i.synced_notion_id), 'every item is still flagged as sent');
  await syncToNotion('c1', 'all');
  assert.equal(notion.live('kanban').length, 2);
  assert.equal(notion.live('history').length, 1);
});

test('after a new analysis, only the cards of the tasks that came back are replaced', async () => {
  await syncToNotion('c1', 'all');
  db.tables.call_analyses.push({
    id: 'a3', call_id: 'c1', status: 'done', created_at: '2026-12-02', summary: 'z',
    tasks: [task('Tarefa nova'), task('Enviar relatório')],
  });
  await syncToNotion('c1', 'all');
  assert.deepEqual(notion.live('kanban').map((p) => p.title).sort(), ['Enviar relatório', 'Revisar posts', 'Tarefa nova']);
});

test('if the new page cannot be created, the old one stays', async () => {
  await syncToNotion('c1', 'all');
  notion.state.failCreate = true;
  const result = await syncToNotion('c1', 'all');
  assert.equal(result.partial, true);
  assert.equal(notion.live('kanban').length, 2);
  assert.equal(notion.live('history').length, 1);
});

test('if the old page cannot be archived, it is reported and the next sync cleans up', async () => {
  await syncToNotion('c1', ['task-0']);
  notion.state.failArchive = true;
  const failed = await syncToNotion('c1', ['task-0']);
  assert.equal(failed.partial, true);
  notion.state.failArchive = false;
  await syncToNotion('c1', ['task-0']);
  assert.equal(notion.live('kanban').length, 1);
});

test('a page deleted by hand in Notion does not block the sync', async () => {
  await syncToNotion('c1', 'all');
  notion.pages.length = 0;
  const result = await syncToNotion('c1', 'all');
  assert.equal(result.partial, false);
});
