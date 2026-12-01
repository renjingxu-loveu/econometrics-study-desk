export const STORAGE_KEY = "econometrics-study.progress.v1";
export const SYNC_PATH = ".study-data/progress.json";
export const MAX_NOTE_LENGTH = 12_000;

const MAX_FILE_BYTES = 900_000;
const MAX_TIMESTAMP = Number.MAX_SAFE_INTEGER - 1;
const TOPIC_ID = /^[4-7]\.[1-9]\d?(?:\.[1-9]\d?)?$/u;
const EXERCISE_ID = /^(?:0|[1-9]\d?)$/u;
const SHA = /^[0-9a-f]{40,64}$/u;
const REPOSITORY_NAME = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/u;
const OWNER_NAME = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/u;

class ProgressError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ProgressError";
    this.status = status;
  }
}

function isRecord(value) {
  if (!value || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function timestamp(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_TIMESTAMP;
}

function nextTimestamp(previous) {
  return Math.min(MAX_TIMESTAMP, Math.max(Date.now(), previous + 1));
}

function defaultTopic() {
  return { done: false, doneAt: 0, note: "", noteAt: 0, exercises: {} };
}

export function emptyProgress() {
  return { version: 1, topics: {} };
}

function normalizeTopic(topic) {
  if (!isRecord(topic)) throw new ProgressError("主题进度格式不正确。");

  const { done = false, doneAt = 0, note = "", noteAt = 0 } = topic;
  if (typeof done !== "boolean" || !timestamp(doneAt) || !timestamp(noteAt)) {
    throw new ProgressError("完成状态或更新时间格式不正确。");
  }
  if (typeof note !== "string" || note.length > MAX_NOTE_LENGTH) {
    throw new ProgressError(`单个知识点的笔记须是 ${MAX_NOTE_LENGTH} 字符以内的文本。`);
  }

  const exercises = {};
  const entries = topic.exercises ?? {};
  if (!isRecord(entries)) throw new ProgressError("练习进度格式不正确。");
  for (const [index, exercise] of Object.entries(entries)) {
    if (!EXERCISE_ID.test(index) || !isRecord(exercise) ||
        typeof exercise.done !== "boolean" || !timestamp(exercise.at)) {
      throw new ProgressError("练习完成状态或更新时间格式不正确。");
    }
    exercises[index] = { done: exercise.done, at: exercise.at };
  }
  return { done, doneAt, note, noteAt, exercises };
}

export function parseProgress(input) {
  let data = input;
  if (typeof data === "string") {
    if (data.length > 2_000_000) throw new ProgressError("学习进度文件过大。");
    try {
      data = JSON.parse(data);
    } catch {
      throw new ProgressError("无法读取学习进度 JSON，请检查文件格式。");
    }
  }

  if (!isRecord(data) || data.version !== 1 || !isRecord(data.topics)) {
    throw new ProgressError("请选择本网站导出的学习进度文件（版本 1）。");
  }

  const progress = emptyProgress();
  for (const id of Object.keys(data.topics).sort()) {
    if (!TOPIC_ID.test(id)) throw new ProgressError("文件中有无法识别的教材章节编号。");
    progress.topics[id] = normalizeTopic(data.topics[id]);
  }
  return progress;
}

// Equal timestamps are broken the same way on every device, so repeated syncs converge.
function latest(left, leftAt, right, rightAt) {
  return rightAt > leftAt || (rightAt === leftAt && right > left) ? right : left;
}

function mergeTopics(left, right) {
  const exercises = {};
  const indices = new Set([...Object.keys(left.exercises), ...Object.keys(right.exercises)]);
  for (const index of indices) {
    const first = left.exercises[index];
    const second = right.exercises[index];
    exercises[index] = first && second
      ? { done: latest(first.done, first.at, second.done, second.at), at: Math.max(first.at, second.at) }
      : first ?? second;
  }
  return {
    done: latest(left.done, left.doneAt, right.done, right.doneAt),
    doneAt: Math.max(left.doneAt, right.doneAt),
    note: latest(left.note, left.noteAt, right.note, right.noteAt),
    noteAt: Math.max(left.noteAt, right.noteAt),
    exercises,
  };
}

export function mergeProgress(left, right) {
  const first = parseProgress(left).topics;
  const second = parseProgress(right).topics;
  const merged = emptyProgress();
  for (const id of [...new Set([...Object.keys(first), ...Object.keys(second)])].sort()) {
    merged.topics[id] = first[id] && second[id]
      ? mergeTopics(first[id], second[id])
      : first[id] ?? second[id];
  }
  return merged;
}

export function exportProgress(state) {
  return JSON.stringify(parseProgress(state), null, 2) + "\n";
}

export function readProgress() {
  let raw;
  try {
    raw = globalThis.localStorage.getItem(STORAGE_KEY);
  } catch {
    return emptyProgress();
  }
  return raw === null ? emptyProgress() : parseProgress(raw);
}

export function saveProgress(state) {
  const merged = mergeProgress(readProgress(), state);
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    throw new ProgressError("浏览器无法保存进度。请导出 JSON 备份，或检查存储设置。");
  }
  return merged;
}

function getEditedTopic(state, id) {
  if (!TOPIC_ID.test(id)) throw new ProgressError("无法识别教材章节编号。");
  const progress = parseProgress(state);
  progress.topics[id] ??= defaultTopic();
  return { progress, topic: progress.topics[id] };
}

export function updateTopic(state, topicId, patch) {
  const { progress, topic } = getEditedTopic(state, topicId);
  if (Object.hasOwn(patch, "done")) {
    if (typeof patch.done !== "boolean") throw new ProgressError("完成状态格式不正确。");
    if (topic.done !== patch.done) {
      topic.done = patch.done;
      topic.doneAt = nextTimestamp(topic.doneAt);
    }
  }
  if (Object.hasOwn(patch, "note")) {
    if (typeof patch.note !== "string" || patch.note.length > MAX_NOTE_LENGTH) {
      throw new ProgressError(`笔记最多 ${MAX_NOTE_LENGTH} 字符。`);
    }
    if (topic.note !== patch.note) {
      topic.note = patch.note;
      topic.noteAt = nextTimestamp(topic.noteAt);
    }
  }
  return progress;
}

export function updateExercise(state, topicId, exerciseIndex, done) {
  const index = String(exerciseIndex);
  if (!EXERCISE_ID.test(index) || typeof done !== "boolean") {
    throw new ProgressError("练习完成状态格式不正确。");
  }
  const { progress, topic } = getEditedTopic(state, topicId);
  const previous = topic.exercises[index];
  if ((previous?.done ?? false) !== done) {
    topic.exercises[index] = { done, at: nextTimestamp(previous?.at ?? 0) };
  }
  return progress;
}

function decodeContent(content) {
  const encoded = content.replace(/\s/gu, "");
  if (encoded.length > Math.ceil(MAX_FILE_BYTES / 3) * 4) {
    throw new ProgressError("GitHub 上的学习进度文件超过 900 KB。");
  }
  try {
    const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ProgressError("GitHub 上的进度文件无法解码，请确认文件为 UTF-8 JSON。");
  }
}

function encodeContent(text) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > MAX_FILE_BYTES) throw new ProgressError("同步文件超过 900 KB。可先导出本地备份。");
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 8_192) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8_192)));
  }
  return btoa(chunks.join(""));
}

function githubError(response) {
  const { status } = response;
  if (status === 401) return new ProgressError("GitHub 令牌无效或已过期。", status);
  if ((status === 403 && response.headers.get("X-RateLimit-Remaining") === "0") || status === 429) {
    return new ProgressError("已达到 GitHub 请求限额，请稍后同步。", status);
  }
  if (status === 403) return new ProgressError("GitHub 已拒绝访问。请检查仓库授权及 Contents 读写权限。", status);
  if (status === 404) return new ProgressError("找不到 GitHub 仓库或分支。请检查名称、令牌权限和分支是否已初始化。", status);
  if (status === 409) return new ProgressError("GitHub 仓库正在更新。请稍后同步。", status);
  if (status === 422) return new ProgressError("GitHub 无法提交文件。请检查分支保护和仓库状态。", status);
  return new ProgressError(`GitHub 返回错误（${status}）。`, status);
}

export class GitHubSync {
  #owner;
  #repo;
  #branch;
  #token;
  #repositoryId;
  #apiBase;
  #controller = new AbortController();
  #writing = false;

  constructor({ token, owner, repo, branch = "" } = {}) {
    const auth = typeof token === "string" ? token.trim() : "";
    const organization = typeof owner === "string" ? owner.trim() : "";
    const repository = typeof repo === "string" ? repo.trim() : "";
    const targetBranch = typeof branch === "string" ? branch.trim() : "";
    if (!/^github_pat_[A-Za-z0-9_]+$/u.test(auth) || auth.length > 1_024) {
      throw new ProgressError("请输入选择了同步仓库的 GitHub 细粒度访问令牌。");
    }
    if (organization.length > 39 || !OWNER_NAME.test(organization) || !REPOSITORY_NAME.test(repository)) {
      throw new ProgressError("请输入有效的 GitHub 所有者和仓库名称。");
    }
    if (targetBranch.length > 255 || /[\u0000-\u0020\u007f]/u.test(targetBranch)) {
      throw new ProgressError("GitHub 分支名称无效。");
    }
    this.#owner = organization;
    this.#repo = repository;
    this.#branch = targetBranch;
    this.#token = auth;
    this.#apiBase = `https://api.github.com/repos/${encodeURIComponent(organization)}/${encodeURIComponent(repository)}`;
  }

  disconnect() {
    this.#controller.abort();
    this.#token = "";
  }

  async #request(suffix = "", { body, allowMissing = false } = {}) {
    if (!this.#token) throw new ProgressError("请重新连接 GitHub。");
    const requestController = new AbortController();
    const abort = () => requestController.abort();
    this.#controller.signal.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(abort, 15_000);
    try {
      // The default API version keeps browser requests within GitHub's documented CORS headers.
      const headers = {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.#token}`,
      };
      if (body) headers["Content-Type"] = "application/json";
      const response = await fetch(this.#apiBase + suffix, {
        method: body ? "PUT" : "GET",
        headers,
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
        redirect: "error",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: requestController.signal,
      });
      if (response.status === 404 && allowMissing) return null;
      if (!response.ok) throw githubError(response);
      return await response.json();
    } catch (error) {
      if (error instanceof ProgressError) throw error;
      if (this.#controller.signal.aborted) throw new ProgressError("已断开 GitHub。");
      if (requestController.signal.aborted) throw new ProgressError("GitHub 响应超时。请重试或先导出本地备份。");
      throw new ProgressError("无法连接 GitHub。请检查网络，或稍后重试。");
    } finally {
      clearTimeout(timeout);
      this.#controller.signal.removeEventListener("abort", abort);
    }
  }

  async #verifyRepository() {
    const repository = await this.#request();
    if (repository?.private !== true || repository.visibility !== "private") {
      throw new ProgressError("学习笔记只能同步到私有仓库。");
    }
    if (repository.has_pages) {
      throw new ProgressError("请选择未启用 GitHub Pages 的独立私有仓库保存学习笔记。");
    }
    if (!Number.isSafeInteger(repository.id) || typeof repository.full_name !== "string" ||
        repository.full_name.toLowerCase() !== `${this.#owner}/${this.#repo}`.toLowerCase() ||
        (this.#repositoryId !== undefined && repository.id !== this.#repositoryId)) {
      throw new ProgressError("GitHub 仓库已变更。请重新连接并检查同步目标。");
    }
    return repository;
  }

  async #verifyBranch(branch) {
    await this.#request(`/branches/${encodeURIComponent(branch)}`);
  }

  async connect() {
    const repository = await this.#verifyRepository();
    const branch = this.#branch || repository.default_branch;
    if (!branch) throw new ProgressError("请先初始化私有仓库并创建默认分支。");
    await this.#verifyBranch(branch);
    this.#branch = branch;
    this.#repositoryId = repository.id;
    return { owner: this.#owner, repo: this.#repo, branch, path: SYNC_PATH };
  }

  #contentPath() {
    return "/contents/" + SYNC_PATH.split("/").map(encodeURIComponent).join("/");
  }

  async pull() {
    if (this.#repositoryId === undefined) throw new ProgressError("请先连接 GitHub。");
    await this.#verifyRepository();
    const search = new URLSearchParams({ ref: this.#branch });
    const file = await this.#request(`${this.#contentPath()}?${search}`, { allowMissing: true });
    if (file === null) {
      await this.#verifyBranch(this.#branch);
      return null;
    }
    if (file.type !== "file" || file.path !== SYNC_PATH || file.encoding !== "base64" ||
        typeof file.content !== "string" || typeof file.sha !== "string" || !SHA.test(file.sha) ||
        file.target || file.submodule_git_url) {
      throw new ProgressError("仓库的同步路径不是普通的学习进度文件。");
    }
    return { state: parseProgress(decodeContent(file.content)), sha: file.sha };
  }

  async push(state) {
    if (this.#writing) throw new ProgressError("同步正在进行。");
    this.#writing = true;
    try {
      const local = parseProgress(state);
      let remote = await this.pull();
      for (let attempt = 0; attempt < 3; attempt++) {
        const merged = remote ? mergeProgress(local, remote.state) : local;
        const json = exportProgress(merged);
        if (remote && json === exportProgress(remote.state)) {
          return { state: merged, sha: remote.sha, commitSha: null, unchanged: true };
        }
        await this.#verifyRepository();
        const body = {
          message: "Update econometrics study progress",
          content: encodeContent(json),
          branch: this.#branch,
        };
        if (remote) body.sha = remote.sha;

        try {
          const result = await this.#request(this.#contentPath(), { body });
          return { state: merged, sha: result.content?.sha, commitSha: result.commit?.sha, unchanged: false };
        } catch (error) {
          if (![409, 422].includes(error.status) || attempt === 2) throw error;
          const latestRemote = await this.pull();
          if (latestRemote?.sha === remote?.sha) throw error;
          remote = latestRemote;
        }
      }
    } finally {
      this.#writing = false;
    }
  }
}
