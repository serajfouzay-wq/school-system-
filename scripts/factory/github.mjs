/**
 * Building a school's installer on GitHub instead of on this computer.
 *
 * Like the POS factory: the school's settings are committed to clients/<id>/
 * in one commit, the "Build school" workflow is started on a Windows runner,
 * followed until it finishes, and the installer it uploads is downloaded.
 * This computer then needs no build tools at all, and Windows' Smart App
 * Control never sees an unsigned build tool.
 *
 * Nothing secret goes to GitHub: the school's settings, its logo and the
 * factory's *public* key. No spreadsheets and no private key. The children's
 * data travels separately, in the signed data file.
 */
import crypto from 'node:crypto'

const API = () => process.env.SCHOOL_FACTORY_GITHUB_API || 'https://api.github.com'
export const WORKFLOW = 'build-school.yml'

export class GitHubError extends Error {
  constructor(message, status) { super(message); this.status = status }
}

async function gh(target, method, path, body, { raw = false } = {}) {
  const res = await fetch(`${API()}/repos/${target.repo}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${target.token}`,
      Accept: raw ? 'application/octet-stream' : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'school-factory',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'follow',
  })
  if (raw && res.ok) return Buffer.from(await res.arrayBuffer())
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* not JSON */ }
  if (!res.ok) {
    const why = json?.message || text.slice(0, 200) || res.statusText
    const plain =
      res.status === 401 ? 'GitHub did not accept the token. Make a new one and paste it in Settings.'
      : res.status === 403 ? `GitHub refused: ${why}. The token needs Contents and Actions set to "Read and write".`
      : res.status === 404 ? `GitHub could not find ${path.split('?')[0]} in ${target.repo}. Check the repository name, and that the token can see it.`
      : `GitHub said: ${why}`
    throw new GitHubError(plain, res.status)
  }
  return json
}

const valid = (t) => {
  if (!/^[\w.-]+\/[\w.-]+$/.test(String(t.repo ?? ''))) throw new GitHubError('The repository should look like your-name/school-system.')
  if (!t.token) throw new GitHubError('Paste a GitHub token in Settings first.')
  if (!t.branch) throw new GitHubError('Which branch? Usually the repository\'s main branch.')
}

/** Checks the repository, the branch, the token's rights and the workflow, in plain words. */
export async function checkRepo(target) {
  valid(target)
  const repo = await gh(target, 'GET', '')
  if (!repo.permissions?.push) throw new GitHubError('The token can read this repository but not write to it. Give it Contents: Read and write.')
  await gh(target, 'GET', `/branches/${encodeURIComponent(target.branch)}`)
  await gh(target, 'GET', `/actions/workflows/${WORKFLOW}`)
  return {
    ok: true,
    private: Boolean(repo.private),
    defaultBranch: repo.default_branch,
    warning: repo.private ? null : 'This repository is public: anyone can see the schools\' names, logos and contact details you build. Make it private.',
    branchWarning: repo.default_branch !== target.branch
      ? `GitHub only starts builds from the default branch (${repo.default_branch}); set Branch to that.`
      : null,
  }
}

/**
 * Commits files into one folder in a single commit, replacing what was there.
 * Returns the new commit's id (or the current one when nothing changed).
 */
export async function publish(target, dir, files, message) {
  valid(target)
  for (let attempt = 1; ; attempt++) {
    const ref = await gh(target, 'GET', `/git/ref/heads/${encodeURIComponent(target.branch)}`)
    const head = ref.object.sha
    const base = await gh(target, 'GET', `/git/commits/${head}`)
    let existing = []
    try {
      existing = (await gh(target, 'GET', `/contents/${dir}?ref=${encodeURIComponent(target.branch)}`))
        .filter((e) => e.type === 'file').map((e) => e.name)
    } catch (e) {
      if (e.status !== 404) throw e
    }
    const tree = []
    for (const [name, bytes] of Object.entries(files)) {
      const blob = await gh(target, 'POST', '/git/blobs', { content: Buffer.from(bytes).toString('base64'), encoding: 'base64' })
      tree.push({ path: `${dir}/${name}`, mode: '100644', type: 'blob', sha: blob.sha })
    }
    for (const stale of existing.filter((n) => !(n in files))) {
      tree.push({ path: `${dir}/${stale}`, mode: '100644', type: 'blob', sha: null })
    }
    const made = await gh(target, 'POST', '/git/trees', { base_tree: base.tree.sha, tree })
    if (made.sha === base.tree.sha) return head
    const commit = await gh(target, 'POST', '/git/commits', { message, tree: made.sha, parents: [head] })
    try {
      await gh(target, 'PATCH', `/git/refs/heads/${encodeURIComponent(target.branch)}`, { sha: commit.sha, force: false })
      return commit.sha
    } catch (e) {
      // Someone else pushed in between: start again from the new head.
      if (e.status === 422 && attempt < 3) continue
      throw e
    }
  }
}

export async function dispatch(target, inputs) {
  valid(target)
  await gh(target, 'POST', `/actions/workflows/${WORKFLOW}/dispatches`, { ref: target.branch, inputs })
}

/** The run started for this build, found by the build id in its title. */
export async function findRun(target, buildId) {
  const runs = await gh(target, 'GET', `/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=30`)
  const run = runs.workflow_runs.find((r) => String(r.display_title ?? r.name ?? '').includes(buildId))
  return run ? { id: run.id, status: run.status, conclusion: run.conclusion, url: run.html_url } : null
}

export async function artifacts(target, runId) {
  const list = await gh(target, 'GET', `/actions/runs/${runId}/artifacts`)
  return list.artifacts.map((a) => ({ id: a.id, name: a.name, size: a.size_in_bytes, expired: a.expired }))
}

/** The artifact's zip. GitHub redirects to short-lived storage; fetch follows it without the token. */
export async function downloadArtifact(target, artifactId) {
  return gh(target, 'GET', `/actions/artifacts/${artifactId}/zip`, null, { raw: true })
}

export const newBuildId = () => crypto.randomUUID()
