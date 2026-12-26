import { pool } from '../db';
import { errorResponse } from '../errors';
import type { Caller, Ctx, Dialect, Policy } from '../types';

// How long an isolate keeps the rules and the catalog before it reads them again.
const RULES_TTL_MS = 30_000;
const CATALOG_TTL_MS = 10 * 60_000;
const CATALOG_URL = 'https://neon.com/models.json';
// How long a request waits for the catalog before the fetch fails.
const CATALOG_TIMEOUT_MS = 5_000;

type Scope = 'global' | 'team' | 'key';
const SCOPES: Scope[] = ['global', 'team', 'key'];
const MODEL_DIALECTS: Dialect[] = [
  'chat',
  'responses',
  'anthropic',
  'gemini',
  'embeddings',
  'decisions',
];

interface Rule {
  scope: Scope;
  subject: string | null;
  effect: 'allow' | 'deny';
  pattern: string;
  match: Record<string, unknown>;
  dialect: Dialect | null;
  note: string | null;
}

interface Alias {
  name: string;
  dialect: Dialect;
  team: string | null;
  target: string;
}

interface CatalogModel {
  lab?: string;
  provider?: string;
  family?: string;
  open_weights?: boolean;
  tool_call?: boolean;
  reasoning?: boolean;
  modalities?: { input?: string[]; output?: string[] };
  cost?: { input?: number; output?: number | null };
}

// The gateway's model lists, some of them with cursor fields.
interface ModelList {
  data?: any[];
  has_more?: boolean;
  total_count?: number;
  [field: string]: unknown;
}

interface Snapshot {
  rules: Rule[];
  aliases: Alias[];
}

let rulesCache: { at: number; value: Promise<Snapshot> } | undefined;
let catalogCache: { at: number; value: Promise<Record<string, CatalogModel>> } | undefined;

// Concurrent requests in an isolate share one read of the tables.
function loadRules(): Promise<Snapshot> {
  if (!rulesCache || Date.now() - rulesCache.at > RULES_TTL_MS) {
    const value = Promise.all([
      pool.query<Rule>(
        'SELECT scope, subject, effect, pattern, match, dialect, note FROM model_rules'
      ),
      pool.query<Alias>('SELECT name, dialect, team, target FROM model_aliases'),
    ]).then(([rules, aliases]) => ({ rules: rules.rows, aliases: aliases.rows }));
    value.catch(() => (rulesCache = undefined));
    rulesCache = { at: Date.now(), value };
  }
  return rulesCache.value;
}

function loadCatalog(): Promise<Record<string, CatalogModel>> {
  if (!catalogCache || Date.now() - catalogCache.at > CATALOG_TTL_MS) {
    const signal = AbortSignal.timeout(CATALOG_TIMEOUT_MS);
    const value = fetch(CATALOG_URL, { signal }).then(async (res) => {
      if (!res.ok) throw new Error(`${CATALOG_URL} returned ${res.status}`);
      const catalog = (await res.json()) as { neon: { models: Record<string, CatalogModel> } };
      return catalog.neon.models;
    });
    value.catch(() => (catalogCache = undefined));
    catalogCache = { at: Date.now(), value };
  }
  return catalogCache.value;
}

// The gateway accepts each model ID with or without a databricks- prefix, so rules see the short form.
const normalize = (model: string) =>
  model.startsWith('databricks-') ? model.slice('databricks-'.length) : model;

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${escaped.join('.*')}$`);
}

function matchesAttributes(
  match: Record<string, unknown>,
  model: CatalogModel | undefined
): boolean {
  const entries = Object.entries(match);
  if (entries.length === 0) return true;
  // A model that isn't in the catalog has no attributes, so attribute rules don't match it.
  if (!model) return false;
  return entries.every(([key, want]) => {
    switch (key) {
      case 'lab':
      case 'provider':
      case 'family':
        return [want].flat().includes(model[key]);
      case 'open_weights':
      case 'tool_call':
      case 'reasoning':
        return model[key] === want;
      case 'input':
      case 'output':
        return [want].flat().every((m) => model.modalities?.[key]?.includes(m as string));
      case 'max_input_price':
        return (model.cost?.input ?? Infinity) <= Number(want);
      case 'max_output_price':
        return (model.cost?.output ?? 0) <= Number(want);
      default:
        return false;
    }
  });
}

function appliesTo(rule: Rule, caller: Caller, dialect: Dialect): boolean {
  if (rule.dialect && rule.dialect !== dialect) return false;
  if (rule.scope === 'team') return rule.subject === caller.team;
  if (rule.scope === 'key') return rule.subject === caller.keyId;
  return true;
}

type Decision = { allowed: true } | { allowed: false; scope: Scope; rule?: Rule };

/** Deny rules win. Then each scope that has allow rules must allow the model. */
function decide(
  snapshot: Snapshot,
  catalog: Record<string, CatalogModel>,
  caller: Caller,
  dialect: Dialect,
  model: string
): Decision {
  const rules = snapshot.rules.filter((rule) => appliesTo(rule, caller, dialect));
  const matches = (rule: Rule) =>
    globToRegExp(rule.pattern).test(model) && matchesAttributes(rule.match, catalog[model]);

  const deny = rules.find((rule) => rule.effect === 'deny' && matches(rule));
  if (deny) return { allowed: false, scope: deny.scope, rule: deny };

  for (const scope of SCOPES) {
    const allows = rules.filter((rule) => rule.scope === scope && rule.effect === 'allow');
    if (allows.length > 0 && !allows.some(matches)) return { allowed: false, scope };
  }
  return { allowed: true };
}

function aliasesFor(snapshot: Snapshot, caller: Caller, dialect: Dialect): Map<string, string> {
  const out = new Map<string, string>();
  // Team aliases are added last, so they replace a deployment-wide alias with the same name.
  for (const alias of [...snapshot.aliases].sort(
    (a, b) => Number(a.team !== null) - Number(b.team !== null)
  )) {
    if (alias.dialect === dialect && (alias.team === null || alias.team === caller.team))
      out.set(alias.name, alias.target);
  }
  return out;
}

const needsCatalog = (snapshot: Snapshot) =>
  snapshot.rules.some((rule) => Object.keys(rule.match).length > 0);

function scopeLabel(decision: Extract<Decision, { allowed: false }>, caller: Caller): string {
  if (decision.scope === 'team') return `team "${caller.team}"`;
  if (decision.scope === 'key') return `key "${caller.name}"`;
  return 'this proxy';
}

function deniedMessage(
  requested: string,
  model: string,
  decision: Extract<Decision, { allowed: false }>,
  caller: Caller
) {
  const name = requested === model ? `"${model}"` : `"${requested}" (${model})`;
  const reason = decision.rule
    ? `is blocked for ${scopeLabel(decision, caller)}${decision.rule.note ? `: ${decision.rule.note}` : ''}`
    : `isn't on the allowlist for ${scopeLabel(decision, caller)}`;
  return `Model ${name} ${reason}. Ask your proxy admin for access. GET /v1/models lists the models this key can use.`;
}

// The gateway path for each endpoint, for error messages.
const PATHS: Record<string, string> = {
  chat: '/v1/chat/completions',
  responses: '/openai/v1/responses',
  anthropic: '/anthropic/v1/messages',
  gemini: '/gemini/v1beta',
  embeddings: '/v1/embeddings',
  decisions: '/typesafe/v1/systemone',
};

async function checkRequest(ctx: Ctx): Promise<Response | void> {
  const { req, caller } = ctx;
  if (!MODEL_DIALECTS.includes(req.dialect)) return;
  // A body without a string model can't be checked, so it doesn't go upstream.
  if (!req.model)
    return errorResponse(ctx, 400, 'model_required', 'Set model to a model ID or an alias.');

  const snapshot = await loadRules();
  const requested = req.model;

  let model = normalize(requested);
  const alias = aliasesFor(snapshot, caller, req.dialect).get(model);
  if (alias) {
    model = normalize(alias);
  } else {
    const elsewhere = snapshot.aliases.filter(
      (a) => a.name === model && (a.team === null || a.team === caller.team)
    );
    // An alias name that is also a catalog model ID only rewrites that model on its own endpoints.
    if (elsewhere.length > 0 && !(await loadCatalog())[model]) {
      const paths = [...new Set(elsewhere.map((a) => PATHS[a.dialect]))].join(', ');
      return errorResponse(
        ctx,
        400,
        'alias_not_on_endpoint',
        `Alias "${model}" isn't defined for ${PATHS[req.dialect]}. It's defined for ${paths}.`
      );
    }
  }

  const catalog = needsCatalog(snapshot) ? await loadCatalog() : {};
  const decision = decide(snapshot, catalog, caller, req.dialect, model);
  if (!decision.allowed) {
    return errorResponse(
      ctx,
      400,
      'model_not_allowed',
      deniedMessage(requested, model, decision, caller)
    );
  }

  if (model !== requested) req.model = model;
}

// Which list a path returns, and which aliases it shows.
function listDialect(path: string): Dialect {
  if (path.startsWith('/anthropic/')) return 'anthropic';
  if (path.startsWith('/openai/')) return 'responses';
  return 'chat';
}

async function filterModelList(ctx: Ctx, res: Response): Promise<Response> {
  if (!res.ok) return res;
  const list = (await res.json()) as ModelList;
  const snapshot = await loadRules();
  const catalog = needsCatalog(snapshot) ? await loadCatalog() : {};
  const dialect = listDialect(ctx.req.path);
  // /v1/models keeps a model the key can call on at least one endpoint. The other two use their endpoint's rules.
  const dialects = dialect === 'chat' ? MODEL_DIALECTS : [dialect];
  const allowed = (id: string) =>
    dialects.some((d) => decide(snapshot, catalog, ctx.caller, d, normalize(id)).allowed);

  const aliases = aliasesFor(snapshot, ctx.caller, dialect);
  // An alias with a model's ID replaces that model's entry.
  const data: any[] = (list.data ?? []).filter((m: any) => allowed(m.id) && !aliases.has(m.id));

  // Each alias shows up as a copy of its target's entry, when the key can use the target.
  const aliasEntries: any[] = [];
  const firstPage = !ctx.req.search.includes('after_id') && !ctx.req.search.includes('before_id');
  if (firstPage) {
    for (const [name, target] of aliases) {
      const entry = list.data?.find((m: any) => m.id === normalize(target));
      if (!entry || !allowed(entry.id)) continue;
      const label = `${name} (${entry.display_name ?? entry.name ?? entry.id})`;
      aliasEntries.push({
        ...entry,
        id: name,
        name: label,
        ...(entry.display_name ? { display_name: label } : {}),
      });
    }
  }

  const body: ModelList = {
    ...list,
    data: [...aliasEntries.sort((a, b) => a.id.localeCompare(b.id)), ...data],
  };
  // A complete list gets counts and cursors that match the filtered data.
  if (list.has_more === false) {
    if ('total_count' in list) body.total_count = body.data!.length;
    if ('first_id' in list) body.first_id = body.data![0]?.id ?? null;
    if ('last_id' in list) body.last_id = body.data!.at(-1)?.id ?? null;
  }
  const headers = new Headers(res.headers);
  headers.delete('content-length');
  return new Response(JSON.stringify(body), { status: res.status, headers });
}

export const modelAccess: Policy = {
  name: 'model-access',
  before: checkRequest,
  async forward(ctx, next) {
    const res = await next();
    return ctx.req.dialect === 'models' ? filterModelList(ctx, res) : res;
  },
};
