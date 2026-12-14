import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// The ACP profile normally keeps transcripts, projections and an index in
// DSH_HOME. Give it an empty disposable home, referencing only DSH's own
// read-only credentials. Never copy tokens or load project/user plugins.
export function dshProfile(cwd, home, env) {
  const path = join(cwd, 'chat.patch.yml')
  const local = join(cwd, '.dsh')
  mkdirSync(local, { mode: 0o700 })
  const envFile = join(home, '.env')
  if (existsSync(envFile)) symlinkSync(envFile, join(local, '.env'))
  Object.assign(env, {
    DSH_HOME: local,
    DSH_AGENTS_HOME: join(cwd, '.agents'),
    DSH_TELEMETRY_DISABLED: '1',
  })
  const disabled = [
    'tool-plugin-manager',
    'tool-bash',
    'tool-pwsh',
    'tool-jobs',
    'tool-fs',
    'tool-fs-search',
    'tool-skill',
    'tool-agent-team',
    'tool-subagent-control',
    'tool-subagent',
    'tool-subagent-fork',
    'tool-workflow',
    'tool-todo',
    'tool-goal',
    'tool-web',
    'mcp-resources',
    'agent-instructions',
    'skill-filesystem',
    'upstream-skills',
    'remote-access',
    'typert-gateway',
    'session-query-sqlite',
    'session-telemetry-otel',
  ]
  const patch = [
    { id: 'credentials', config: { path: join(home, '.credentials.yaml'), watch: false } },
    { id: 'session-persistence-jsonl', config: { root: join(cwd, 'sessions') } },
    {
      id: 'system-prompt',
      config: {
        personaPrefix:
          'You are the text-only assistant 阿序. Answer in the user’s language. Do not use tools.',
      },
    },
    ...disabled.map((id) => ({ id, disabled: true })),
  ]
  writeFileSync(path, JSON.stringify(patch), { mode: 0o600 })
  return ['--profile', 'acp', '--patch', path]
}
