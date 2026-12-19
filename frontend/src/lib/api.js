function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function errorMessage(data, status) {
  if (typeof data?.detail === "string") return data.detail;
  if (typeof data?.message === "string") return data.message;
  return `Request failed (HTTP ${status}).`;
}

function responseError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export async function fetchJson(url, options = {}) {
  const { timeoutMs = 1800, ...requestOptions } = options;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(url, { ...requestOptions, signal: controller.signal });
    const contentType = response.headers.get("content-type") || "";
    const isJson = contentType.toLowerCase().includes("application/json") || contentType.toLowerCase().includes("+json");
    const text = await response.text();
    let data = {};
    if (text && isJson) {
      try {
        data = JSON.parse(text);
      } catch {
        throw responseError("The service returned invalid JSON.", response.status);
      }
    }
    if (!response.ok) {
      if (!isJson && text) throw responseError(`The service returned a non-JSON error page (HTTP ${response.status}).`, response.status);
      throw responseError(errorMessage(data, response.status), response.status);
    }
    if (!isJson) throw responseError("The service returned a non-JSON response.", response.status);
    if (data === null) throw responseError("The service returned an empty JSON response.", response.status);
    return data;
  } catch (error) {
    if (error.name === "AbortError") throw new Error(`Request timed out after ${timeoutMs} ms.`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function normalizeGraph(payload, fallback) {
  if (!isRecord(payload)) return fallback;
  const sourceNodes = Array.isArray(payload.nodes) ? payload.nodes : fallback.nodes;
  const nodes = sourceNodes
    .filter((node) => isRecord(node) && typeof node.id === "string")
    .map((node) => ({
      ...node,
      name: typeof node.name === "string" ? node.name : node.id,
      path: typeof node.path === "string" ? node.path : node.id,
      imports: Array.isArray(node.imports) ? node.imports.filter((item) => typeof item === "string") : [],
      imported_by: Array.isArray(node.imported_by) ? node.imported_by.filter((item) => typeof item === "string") : [],
      symbol_details: (Array.isArray(node.symbol_details) ? node.symbol_details : Array.isArray(node.symbols) ? node.symbols : [])
        .filter(isRecord),
      loc: Number.isFinite(node.loc) ? node.loc : Number.isFinite(node.weight) ? node.weight : 0,
      symbols: Number.isFinite(node.symbols) ? node.symbols : Number.isFinite(node.symbol_count) ? node.symbol_count : 0,
      dependency_count: Number.isFinite(node.dependency_count) ? node.dependency_count : Array.isArray(node.imports) ? node.imports.length : 0,
      impact: Number.isFinite(node.impact) ? node.impact : 0,
      syntax_errors: Number.isFinite(node.syntax_errors) ? node.syntax_errors : 0,
    }));
  const edges = (Array.isArray(payload.edges) ? payload.edges : fallback.edges)
    .filter((edge) => isRecord(edge) && typeof edge.source === "string" && typeof edge.target === "string");
  const files = (Array.isArray(payload.files) ? payload.files : fallback.files)
    .filter((file) => isRecord(file) && typeof file.path === "string");
  const symbols = (Array.isArray(payload.symbols) ? payload.symbols : fallback.symbols)
    .filter((symbol) => isRecord(symbol) && typeof symbol.name === "string");
  const statsInput = isRecord(payload.stats) ? payload.stats : {};
  const stats = {
    ...fallback.stats,
    ...statsInput,
    files: Number.isFinite(statsInput.files) ? statsInput.files : nodes.length,
    symbols: Number.isFinite(statsInput.symbols) ? statsInput.symbols : symbols.length,
    syntax_errors: Number.isFinite(statsInput.syntax_errors) ? statsInput.syntax_errors : 0,
    syntax_checked: Number.isFinite(statsInput.syntax_checked) ? statsInput.syntax_checked : 0,
    syntax_unsupported: Number.isFinite(statsInput.syntax_unsupported) ? statsInput.syntax_unsupported : 0,
  };
  return { ...payload, nodes, edges, files, symbols, stats };
}

export function normalizeOverview(payload, fallback, graph) {
  if (!isRecord(payload)) return { ...fallback, graph };
  return {
    ...fallback,
    ...payload,
    active_incidents: Array.isArray(payload.active_incidents) ? payload.active_incidents : fallback.active_incidents,
    recurring_patterns: Array.isArray(payload.recurring_patterns) ? payload.recurring_patterns : fallback.recurring_patterns,
    recent_fixes: Array.isArray(payload.recent_fixes) ? payload.recent_fixes : fallback.recent_fixes,
    codebase: isRecord(payload.codebase) ? payload.codebase : graph.stats,
    graph,
  };
}

export function normalizeHealth(payload, fallback) {
  if (!isRecord(payload)) return fallback;
  const backend = isRecord(payload.backend) ? payload.backend : fallback.backend;
  const hindsight = isRecord(payload.hindsight) ? payload.hindsight : fallback.hindsight;
  return {
    ...fallback,
    ...payload,
    backend: { ...fallback.backend, ...backend },
    hindsight: { ...fallback.hindsight, ...hindsight },
  };
}
