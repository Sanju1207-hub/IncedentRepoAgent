import { fetchJson } from "./api.js";

const SOURCE_EXTENSIONS = new Set([".py", ".js", ".jsx", ".ts", ".tsx"]);
const MAX_FILES = 120;
const MAX_FILE_BYTES = 180_000;

export function parseGithubRepository(value) {
  const input = value.trim();
  let pathname;
  if (/^https:\/\//i.test(input)) {
    let url;
    try {
      url = new URL(input);
    } catch {
      return null;
    }
    if (url.hostname.toLowerCase() !== "github.com" || url.username || url.password || url.search || url.hash) return null;
    pathname = url.pathname;
  } else if (input && !input.includes(":") && !input.includes("?") && !input.includes("#")) {
    pathname = input;
  } else {
    return null;
  }
  const path = pathname.trim().replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
  const parts = path.split("/");
  if (parts.length !== 2) return null;
  const [owner, repository] = parts;
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner)) return null;
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(repository) || repository === "." || repository === ".." || repository.includes("..")) return null;
  return {
    owner,
    repository,
    slug: `${owner}/${repository}`,
    url: `https://github.com/${owner}/${repository}`,
  };
}

function githubHeaders(token) {
  return {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function githubApi(url, token) {
  try {
    return await fetchJson(url, { headers: githubHeaders(token), timeoutMs: 15_000 });
  } catch (error) {
    const status = error.status;
    if (status === 404) throw new Error("Repository not found or private. Check its URL or add a read-only token.");
    if (status === 401) throw new Error("GitHub rejected the read-only token. Check it and try again.");
    if (status === 403 || status === 429) throw new Error("GitHub API rate limit reached. Add a read-only token or try again later.");
    throw error;
  }
}

function sourceImports(path, content) {
  const found = new Set();
  if (path.endsWith(".py")) {
    for (const match of content.matchAll(/^\s*from\s+([\w.]+)/gm)) found.add(match[1]);
    for (const match of content.matchAll(/^\s*import\s+([\w., ]+)/gm)) {
      for (const item of match[1].split(",")) found.add(item.trim().split(/\s+as\s+/)[0]);
    }
  } else {
    const patterns = [
      /^\s*import\s+(?:[^;\n]*?\s+from\s+)?['"]([^'"]+)['"]/gm,
      /^\s*export\s+[^;\n]*?\s+from\s+['"]([^'"]+)['"]/gm,
      /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    ];
    for (const pattern of patterns) {
      for (const match of content.matchAll(pattern)) found.add(match[1]);
    }
  }
  return [...found];
}

function sourceSymbols(path, content) {
  const patterns = path.endsWith(".py")
    ? [
      { kind: "function", regex: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/gm },
      { kind: "class", regex: /^\s*class\s+([A-Za-z_]\w*)/gm },
    ]
    : [
      { kind: "function", regex: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm },
      { kind: "class", regex: /^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/gm },
      { kind: "function", regex: /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^;\n]*=>|[A-Za-z_$][\w$]*\s*=>)/gm },
    ];
  const symbols = [];
  const seen = new Set();
  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern.regex)) {
      const line = content.slice(0, match.index).split(/\r?\n/).length;
      const key = `${match[1]}:${line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      symbols.push({ name: match[1], kind: pattern.kind, file: path, line });
    }
  }
  return symbols;
}

function resolveImport(source, imported, knownPaths) {
  let base;
  if (imported.startsWith(".")) {
    const parts = [...source.split("/").slice(0, -1), ...imported.split("/")];
    const normalized = [];
    for (const part of parts) {
      if (!part || part === ".") continue;
      if (part === "..") normalized.pop();
      else normalized.push(part);
    }
    base = normalized.join("/");
  } else if (source.endsWith(".py")) {
    base = imported.replace(/\./g, "/");
  } else {
    return null;
  }
  const candidates = [
    base,
    ...[...SOURCE_EXTENSIONS].map((extension) => `${base}${extension}`),
    ...[".js", ".jsx", ".ts", ".tsx"].map((extension) => `${base}/index${extension}`),
    `${base}/__init__.py`,
  ];
  return candidates.find((candidate) => knownPaths.has(candidate))
    || [...knownPaths].find((path) => candidates.some((candidate) => path.endsWith(`/${candidate}`))
      && !path.endsWith(".tsx.map"));
}

function buildGraph(repo, branch, sourceByPath, truncated) {
  const files = [];
  const symbols = [];
  const importsByPath = new Map();
  for (const [path, content] of Object.entries(sourceByPath)) {
    const fileSymbols = sourceSymbols(path, content);
    const imports = sourceImports(path, content);
    const syntaxError = null;
    symbols.push(...fileSymbols);
    importsByPath.set(path, imports);
    files.push({
      path,
      name: path.split("/").pop(),
      loc: content.split(/\r?\n/).length,
      symbol_count: fileSymbols.length,
      symbols: fileSymbols,
      imports,
      syntax_error: syntaxError,
      syntax_status: "unverified",
    });
  }
  const knownPaths = new Set(Object.keys(sourceByPath));
  const edges = [];
  const seenEdges = new Set();
  for (const [source, imports] of importsByPath) {
    for (const imported of imports) {
      const target = resolveImport(source, imported, knownPaths);
      if (!target || target === source) continue;
      const key = `${source}->${target}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      edges.push({ source, target });
    }
  }
  const incoming = new Map([...knownPaths].map((path) => [path, []]));
  for (const edge of edges) incoming.get(edge.target)?.push(edge.source);
  const nodes = files.map((file) => {
    const dependents = incoming.get(file.path) || [];
    const visited = new Set();
    const pending = [...dependents];
    while (pending.length) {
      const current = pending.pop();
      if (visited.has(current)) continue;
      visited.add(current);
      pending.push(...(incoming.get(current) || []));
    }
    return {
      ...file,
      id: file.path,
      status: "unchanged",
      syntax_errors: 0,
      imported_by: [...dependents].sort(),
      dependency_count: file.imports.length,
      dependent_count: dependents.length,
      impact: Math.min(100, Math.max(1, Math.round((visited.size + 1) / Math.max(files.length, 1) * 100))),
      weight: Math.min(100, Math.max(8, file.loc)),
    };
  });
  return {
    source: "github",
    repo_url: repo.url,
    repo: repo.slug,
    branch,
    truncated,
    filesMapped: nodes.length,
    bugs: 0,
    nodes,
    edges,
    files,
    symbols,
    issues: [],
    stats: {
      files: files.length,
      symbols: symbols.length,
      syntax_errors: 0,
      syntax_checked: 0,
      syntax_unsupported: files.length,
    },
    warning: truncated
      ? "The browser scanner reached its source-file limit; add a read-only token to index up to 120 files. Syntax validation is not available in local fallback mode."
      : "The browser-only scanner indexes symbols and imports; syntax validation is not available in local fallback mode.",
  };
}

async function fetchFileSource(repo, branch, path, token) {
  const filePath = path.split("/").map(encodeURIComponent).join("/");
  const content = await githubApi(
    `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repository)}/contents/${filePath}?ref=${encodeURIComponent(branch)}`,
    token,
  );
  if (content.encoding !== "base64" || typeof content.content !== "string") {
    throw new Error(`GitHub did not return readable text for ${path}.`);
  }
  const bytes = Uint8Array.from(atob(content.content.replace(/\s/g, "")), (character) => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export async function scanGithubRepository({ repoUrl, branch = "", token = "", onStep }) {
  const repo = parseGithubRepository(repoUrl);
  if (!repo) throw new Error("Paste a GitHub URL in owner/repository format.");
  onStep?.(0);
  const base = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repository)}`;
  const metadata = await githubApi(base, token);
  const resolvedBranch = branch.trim() || metadata.default_branch;
  if (!resolvedBranch) throw new Error("GitHub did not report a default branch for this repository.");
  onStep?.(1);
  const tree = await githubApi(`${base}/git/trees/${encodeURIComponent(resolvedBranch)}?recursive=1`, token);
  const sourceEntries = (Array.isArray(tree.tree) ? tree.tree : [])
    .filter((entry) => entry?.type === "blob" && SOURCE_EXTENSIONS.has(`.${entry.path?.split(".").pop()?.toLowerCase()}`))
    .filter((entry) => !Number.isFinite(entry.size) || entry.size <= MAX_FILE_BYTES);
  const fileLimit = token ? MAX_FILES : 40;
  const entries = sourceEntries.slice(0, fileLimit);
  if (!entries.length) throw new Error("No supported Python, JavaScript, or TypeScript source files were found on this branch.");
  onStep?.(2);
  const sources = {};
  for (let offset = 0; offset < entries.length; offset += 8) {
    const batch = entries.slice(offset, offset + 8);
    const contents = await Promise.all(batch.map((entry) => fetchFileSource(repo, resolvedBranch, entry.path, token)));
    batch.forEach((entry, index) => { sources[entry.path] = contents[index]; });
  }
  onStep?.(3);
  const result = buildGraph(repo, resolvedBranch, sources, Boolean(tree.truncated) || sourceEntries.length > entries.length);
  return { ...result, sources };
}

export async function fetchGithubSource(repository, path) {
  const repo = parseGithubRepository(repository?.repo_url || "");
  if (!repo || !repository?.branch) throw new Error("No scanned GitHub repository is selected.");
  return fetchFileSource(repo, repository.branch, path, repository.token || "");
}
