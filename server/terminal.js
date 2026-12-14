import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UserError, need } from './errors.js'

// The OS applies the same policy to the shell, pipelines and all subprocesses.
// Real writes and deliveries go through the file/approval tools, never a parser
// trying to infer side effects from the spelling of a shell command.
const profile = String.raw`(version 1)
(deny default)
(allow process-fork sysctl-read file-read-metadata)
(allow file-read* process-exec file-map-executable
  (subpath "/bin") (subpath "/sbin") (subpath "/usr") (subpath "/System")
  (subpath "/Library/Developer/CommandLineTools") (subpath "/opt/homebrew")
  (literal (param "NODE")))
(allow file-read* (literal "/") (subpath "/private/etc") (subpath "/usr/share")
  (literal "/dev/urandom") (literal "/dev/random") (literal "/dev/zero")
  (subpath (param "HOME")))
(deny file-read* (subpath (param "LIBRARY")) (subpath (param "PROJECTS")))
(allow file-read* (literal (param "LIBRARY")) (subpath (param "DATA")) (subpath (param "CONTAINERS"))
  (subpath (param "GROUPS")) (subpath (param "PROJECT")))
(deny file-read*
  (regex #"/([.]ssh|[.]gnupg|[.]aws|[.]kube|[.]docker|[.]git|[.]config/gh|[.]config/gcloud|[.]config/op|[.]azure|[.]password-store|[.]Trash|[.]DS_Store|[.]npm|[.]netrc|[.]pypirc|[.]zshrc|[.]bashrc|[.]bash_profile|[.]profile|[.]local/share/keyrings|Keychains|Cookies|Local Storage|Login Data|Web Data|Session Storage|Network|Local State|Default/Sessions|Profile [0-9]+/Sessions|CloudKit|Accounts|Safari|AddressBook|Google/Chrome|Firefox|Arc/User Data)(/|$)")
  (regex #"/([.]env([.][^/]*)?|[.]netrc|[.]npmrc|[.]bash_history|[.]zsh_history|[.]git-credentials|id_rsa|id_ed25519|[.]?secrets?[^/]*|[.]?auth([._-][^/]*)?|[.]?credentials?[^/]*|[.]?tokens?([._-][^/]*)?|[.]?config[.](toml|yaml|yml|json|jsonc)|installation_id|[.]?oauth[^/]*|[.]?access[_-]?token[^/]*|local[.]properties|Login Data|[^/]+[.](p12|key|kdbx|pem|keychain-db))$"))
(allow file-read* file-write* (subpath (param "WORK")) (literal "/dev/null"))
`
function run(args, env, cwd, signal) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/sandbox-exec', args, {
      cwd,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = '',
      stderr = '',
      bytes = 0,
      truncated = false
    const stop = () => {
      if (!child.pid) return
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {}
    }
    signal.addEventListener('abort', stop, { once: true })
    const capture = (cb) => (chunk) => {
      bytes += chunk.length
      if (bytes > 256 * 1024) {
        truncated = true
        stop()
        return
      }
      cb(chunk)
    }
    child.stdout.setEncoding('utf8').on(
      'data',
      capture((s) => {
        stdout += s
      }),
    )
    child.stderr.setEncoding('utf8').on(
      'data',
      capture((s) => {
        stderr += s
      }),
    )
    child.once('error', () => reject(new UserError('无法启动 Mac 终端。')))
    child.once('exit', stop)
    child.once('close', (code, reason) => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) return reject(signal.reason)
      resolve({ code: code ?? -1, stdout, stderr: stderr || reason || '', truncated })
    })
  })
}

export function createTerminal({ home, project, projects, blocked, enabled, clean }) {
  let work
  return {
    async bash(command, parent) {
      enabled()
      need(command.trim() && !command.includes('\0'), '请提供要运行的命令。')
      work ||= realpathSync(mkdtempSync(join(tmpdir(), 'axu-shell-')))
      const library = join(home, 'Library')
      const params = {
        WORK: work,
        HOME: home,
        LIBRARY: library,
        DATA: join(library, 'Application Support'),
        CONTAINERS: join(library, 'Containers'),
        GROUPS: join(library, 'Group Containers'),
        PROJECT: project || work,
        PROJECTS: projects || work,
        NODE: process.execPath,
      }
      const exclusions = blocked.map((path, i) => {
        params['BLOCK' + i] = path
        return '(deny file-read* (subpath (param "BLOCK' + i + '")))'
      })
      const shell = 'ulimit -t 10; ulimit -f 65536; ulimit -n 128; set -o pipefail\n' + command
      const args = [
        ...Object.entries(params).flatMap(([k, v]) => ['-D', k + '=' + v]),
        '-p',
        profile + exclusions.join('\n'),
        '/bin/bash',
        '--noprofile',
        '--norc',
        '-c',
        shell,
      ]
      const env = {
        HOME: home,
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin',
        LANG: 'en_US.UTF-8',
        LC_ALL: 'en_US.UTF-8',
        TMPDIR: work,
        SQLITE_TMPDIR: work,
        AXU_NODE: process.execPath,
        PROJECT: project || home,
      }
      const timeout = AbortSignal.timeout(15000)
      const signal = parent ? AbortSignal.any([parent, timeout]) : timeout
      let result
      try {
        result = await run(args, env, project && existsSync(project) ? project : home, signal)
      } catch (error) {
        parent?.throwIfAborted()
        if (timeout.aborted) throw new UserError('终端运行超过 15 秒，试着缩小查询范围。')
        throw error
      }
      enabled()
      const body = clean(result.stdout),
        errors = clean(result.stderr)
      return {
        exitCode: result.code,
        stdout: body.slice(0, 12000),
        stderr: errors.slice(0, 2000),
        truncated: result.truncated || body.length > 12000 || errors.length > 2000,
      }
    },
    get work() {
      return work
    },
    close() {
      if (work) rmSync(work, { recursive: true, force: true })
    },
  }
}
