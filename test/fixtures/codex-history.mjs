import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

// Disposable, minimal versions of the desktop indexes. No Codex login or
// process is required to read a saved conversation.
export function codexLibrary(home, threads) {
  const root = join(home, '.codex')
  mkdirSync(root, { recursive: true })
  const state = new DatabaseSync(join(root, 'state_5.sqlite'))
  const history = new DatabaseSync(join(root, 'thread_history_1.sqlite'))
  try {
    state.exec(
      'CREATE TABLE threads(id TEXT PRIMARY KEY, name TEXT, cwd TEXT, updated_at INTEGER, source TEXT, thread_source TEXT, archived INTEGER, originator TEXT)',
    )
    history.exec(
      'CREATE TABLE thread_items(thread_id TEXT, turn_id TEXT, rollout_ordinal INTEGER, created_at_ms INTEGER, item_json TEXT, item_type TEXT)',
    )
    const thread = state.prepare('INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)')
    const item = history.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?,?)')
    for (const [i, row] of threads.entries()) {
      const id = '019abffe-1234-7432-b618-c431df44' + String(i).padStart(4, '0')
      const at = row.at ?? Date.now() - i * 60000
      thread.run(
        id,
        row.name,
        join(home, row.folder || '音乐'),
        Math.floor(at / 1000),
        row.source || 'vscode',
        row.kind || 'user',
        +!!row.archived,
        row.originator || 'Codex Desktop',
      )
      let turn = 0
      for (const [j, message] of row.turns.entries()) {
        const now = at + (j - row.turns.length) * 1000
        const data =
          typeof message === 'string'
            ? { type: 'userMessage', content: [{ type: 'text', text: message }] }
            : message
        if (data.type === 'userMessage') turn++
        item.run(id, String(turn), j, now, JSON.stringify(data), data.type)
      }
    }
  } finally {
    state.close()
    history.close()
  }
}
export const pianoThreads = [
  {
    name: '标指法',
    turns: ['请把左右手分开标出指法。', { type: 'commandExecution', aggregatedOutput: 'NEVER_INCLUDE' }],
  },
  {
    name: '移调',
    turns: ['把这段降半音给我练习。', { type: 'agentMessage', phase: 'final_answer', text: 'NEVER_INCLUDE' }],
  },
]
