import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { AgentApiError, createAgentApiClient } from '../src/services/agentApiClient.ts';
import {
  isPartialInvestigation,
  parseGithubRepoInput,
  validateAgentInvestigateResponse,
  validateAgentStatusResponse,
  validateGitRefInput,
} from '../src/types/agent.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeSampleInvestigatePayload(overrides?: Record<string, unknown>) {
  return {
    job_id: 'abc12345',
    static_analysis_only: true,
    executed_repo_code: false,
    untrusted_content_notice: 'Untrusted content analyzed via AST only.',
    ai_explanation: {
      summary: 'Synthetic repository summary.',
      observed_facts: [{ text: 'Found linear_search in algorithms/search.py', seq: null, line: 6 }],
      inferences: ['Looks like a small algorithm sandbox.'],
      suggestions: ['Add unit tests.'],
      requested_mode: 'deterministic',
      active_provider: 'deterministic',
      provider_mode: 'deterministic',
      billing_scope: 'none',
      model: 'codelens-deterministic-v1',
      is_llm: false,
      fallback_used: false,
      fallback_reason: null,
      trace_grounded: false,
      trace_source_mode: null,
      trace_session_id: null,
      latency_ms: 1.2,
      usage: null,
      warnings: [],
      privacy_notice: 'No external provider called.',
    },
    result: {
      ok: true,
      task: 'investigate_repo',
      static_analysis_only: true,
      executed_repo_code: false,
      connector_configured: true,
      discovery_available: true,
      partial_discovery: false,
      discovery_truncated: false,
      discovery_reason_code: null,
      connectors: [
        {
          provider: 'custom_api',
          connection_id_hint: '****0000',
          status: 'connected',
          allowed_for_sprite: true,
          reason_code: null,
        },
      ],
      available_providers: ['github'],
      owner: 'acme',
      repo: 'demo-repo',
      ref: 'main',
      default_branch: 'main',
      description: 'Synthetic demo repo',
      tree_preview: ['README.md', 'main.py'],
      tree_truncated: false,
      files_analyzed: [
        {
          path: 'main.py',
          language: 'python',
          size_bytes: 120,
          line_count: 10,
          parsed_ok: true,
          syntax_error: null,
          module_docstring: 'Entry module.',
          imports: [{ module: 'math', lineno: 1 }],
          functions: [
            {
              name: 'main',
              lineno: 3,
              end_lineno: 7,
              args: [],
              decorators: [],
              is_async: false,
              docstring: 'Run demo.',
            },
          ],
          classes: [],
          entry_points: [9],
          risky_patterns: [],
          injection_flags: [],
          analysis_truncated: false,
        },
      ],
      readme_injection_flags: [],
      truncated: false,
      warnings: [],
      error: null,
      ...overrides,
    },
  };
}

test('parseGithubRepoInput accepts valid slugs and GitHub URLs and rejects unsafe inputs', () => {
  assert.deepEqual(parseGithubRepoInput('acme/demo-repo'), {
    owner: 'acme',
    repo: 'demo-repo',
    slug: 'acme/demo-repo',
  });
  assert.deepEqual(parseGithubRepoInput('https://github.com/acme/demo-repo/'), {
    owner: 'acme',
    repo: 'demo-repo',
    slug: 'acme/demo-repo',
  });
  assert.deepEqual(parseGithubRepoInput('https://github.com/acme/demo-repo.git'), {
    owner: 'acme',
    repo: 'demo-repo',
    slug: 'acme/demo-repo',
  });

  for (const bad of [
    '',
    'onlyowner',
    'a/b/c',
    '../evil',
    'acme/..',
    'http://github.com/acme/repo',
    'https://evil.example/acme/repo',
    'https://user:pass@github.com/acme/repo',
    'https://github.com/acme/repo?tab=readme',
    'https://github.com/acme/repo#top',
    'https://github.com/acme/repo/tree/main',
    'acme/repo with spaces',
    'acme/repo\\file',
  ]) {
    assert.throws(() => parseGithubRepoInput(bad), `Should reject: ${bad}`);
  }

  assert.equal(validateGitRefInput(''), null);
  assert.equal(validateGitRefInput('main'), 'main');
  assert.equal(validateGitRefInput('feature/ast-scan'), 'feature/ast-scan');
  for (const badRef of ['../main', 'main?x=1', 'main#1', 'main//x', 'main/']) {
    assert.throws(() => validateGitRefInput(badRef), `Should reject ref: ${badRef}`);
  }
});

test('validators enforce read-only invariants and detect partial results', () => {
  const status = validateAgentStatusResponse({
    deployment_scope: 'single_user_local_dev',
    sprites_enabled: false,
    token_configured: false,
    sprite_configured: true,
    connector_configured: false,
    allowlist_configured: true,
    allowed_repos: ['acme/demo-repo'],
    arbitrary_remote_exec_enabled: false,
    static_analysis_only: true,
    api_version: '2026-12-01',
    busy: false,
    message: 'Disabled.',
  });
  assert.equal(status.sprites_enabled, false);
  assert.deepEqual(status.allowed_repos, ['acme/demo-repo']);

  assert.throws(() =>
    validateAgentStatusResponse({
      deployment_scope: 'single_user_local_dev',
      sprites_enabled: false,
      token_configured: false,
      sprite_configured: true,
      connector_configured: false,
      arbitrary_remote_exec_enabled: true, // forbidden
      static_analysis_only: true,
      api_version: '2026-12-01',
      busy: false,
      message: 'Bad.',
    }),
  );

  const valid = validateAgentInvestigateResponse(makeSampleInvestigatePayload());
  assert.equal(isPartialInvestigation(valid.result), false);

  const partial = validateAgentInvestigateResponse(
    makeSampleInvestigatePayload({ truncated: true, warnings: ['File limit reached'] }),
  );
  assert.equal(isPartialInvestigation(partial.result), true);

  assert.throws(() =>
    validateAgentInvestigateResponse({
      ...makeSampleInvestigatePayload(),
      executed_repo_code: true,
    }),
  );
});

test('agentApiClient handles success, partial, disabled, unauthorized, connector missing, timeout, and malformed responses', async () => {
  const seenCalls: Array<{ url: string; method: string; body?: string }> = [];

  const successClient = createAgentApiClient({
    baseUrl: 'http://127.0.0.1:8000/',
    fetchImpl: async (input, init) => {
      seenCalls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      if (String(input).endsWith('/api/agent/status')) {
        return jsonResponse({
          deployment_scope: 'single_user_local_dev',
          sprites_enabled: false,
          token_configured: true,
          sprite_configured: true,
          connector_configured: false,
          allowlist_configured: true,
          allowed_repos: ['acme/demo-repo'],
          arbitrary_remote_exec_enabled: false,
          static_analysis_only: true,
          api_version: '2026-12-01',
          busy: false,
          message: 'Disabled.',
        });
      }
      return jsonResponse(
        makeSampleInvestigatePayload({ tree_truncated: true, warnings: ['Truncated tree'] }),
      );
    },
  });

  const st = await successClient.fetchAgentStatus();
  assert.equal(st.sprites_enabled, false);
  const inv = await successClient.investigateRepository({
    owner: 'acme',
    repo: 'demo-repo',
    ref: 'main',
    max_files: 5,
    include_ai_explanation: true,
    ai_mode_override: 'deterministic',
  });
  assert.equal(inv.executed_repo_code, false);
  assert.equal(isPartialInvestigation(inv.result), true);
  assert.equal(seenCalls[1].url, 'http://127.0.0.1:8000/api/agent/investigate');
  assert.equal(seenCalls[1].method, 'POST');
  assert.equal(JSON.parse(seenCalls[1].body ?? '{}').task, 'investigate_repo');

  const errorCases: Array<[number, string, string]> = [
    [503, 'sprites_disabled', 'Sprites disabled'],
    [403, 'repository_not_allowed', 'Not allowlisted'],
    [503, 'connector_not_configured', 'No connector'],
  ];
  for (const [httpStatus, code, message] of errorCases) {
    const errClient = createAgentApiClient({
      baseUrl: 'http://127.0.0.1:8000',
      fetchImpl: async () => jsonResponse({ detail: { code, message } }, httpStatus),
    });
    await assert.rejects(
      () => errClient.investigateRepository({ owner: 'acme', repo: 'other' }),
      (err: unknown) =>
        err instanceof AgentApiError && err.status === httpStatus && err.code === code,
    );
  }

  // Malformed JSON and non-JSON response
  const badJsonClient = createAgentApiClient({
    baseUrl: 'http://127.0.0.1:8000',
    fetchImpl: async () =>
      new Response('{bad-json', { status: 200, headers: { 'content-type': 'application/json' } }),
  });
  await assert.rejects(
    () => badJsonClient.fetchAgentStatus(),
    (err: unknown) => err instanceof AgentApiError && err.code === 'malformed_json',
  );

  const nonJsonClient = createAgentApiClient({
    baseUrl: 'http://127.0.0.1:8000',
    fetchImpl: async () =>
      new Response('<html>err</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
  });
  await assert.rejects(
    () => nonJsonClient.fetchAgentStatus(),
    (err: unknown) => err instanceof AgentApiError && err.code === 'invalid_content_type',
  );

  // Timeout aborts cleanly and maps to 504 request_timeout
  const timeoutClient = createAgentApiClient({
    baseUrl: 'http://127.0.0.1:8000',
    timeoutMs: 25,
    fetchImpl: async (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      }),
  });
  await assert.rejects(
    () => timeoutClient.investigateRepository({ owner: 'acme', repo: 'demo-repo' }),
    (err: unknown) =>
      err instanceof AgentApiError && err.status === 504 && err.code === 'request_timeout',
  );
});

test('frontend agent code never calls GitHub directly, executes remote code, or exposes connector IDs', () => {
  const files = [
    '../src/services/agentApiClient.ts',
    '../src/services/agentApi.ts',
    '../src/pages/ProjectExplorerPage.tsx',
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.resolve(import.meta.dirname, rel), 'utf-8');
    assert.doesNotMatch(content, /api\.github\.com/);
    assert.doesNotMatch(content, /sprite\.internal/);
    assert.doesNotMatch(content, /\/api\/executions\/remote/);
    assert.doesNotMatch(content, /github_pat_|ghp_|fm2_/);
  }
  const pageContent = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/pages/ProjectExplorerPage.tsx'),
    'utf-8',
  );
  assert.doesNotMatch(pageContent, /connection_id_hint/);
});

test('public investigation, multi-language schema, history, and auth status work cleanly', async () => {
  const pubPayload = makeSampleInvestigatePayload({
    access_mode: 'public_api',
    cached: true,
    files_analyzed: [
      {
        path: 'src/app.ts',
        language: 'typescript',
        analysis_method: 'structural_heuristic',
        size_bytes: 120,
        line_count: 10,
        parsed_ok: true,
        syntax_error: null,
        module_docstring: null,
        imports: [{ module: 'react', lineno: 1 }],
        functions: [{ name: 'App', lineno: 3, end_lineno: null, args: [], decorators: [], is_async: false, docstring: null }],
        classes: [],
        entry_points: [],
        risky_patterns: [
          {
            kind: 'xss_sink',
            symbol: 'innerHTML',
            lineno: 5,
            severity: 'high',
            explanation: 'Avoid raw HTML assignment.',
          },
        ],
        injection_flags: [],
        analysis_truncated: false,
      },
    ],
  });

  const client = createAgentApiClient({
    baseUrl: 'http://127.0.0.1:8000',
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith('/api/agent/investigate/public')) return jsonResponse(pubPayload);
      if (url.endsWith('/api/agent/history')) {
        return jsonResponse({
          items: [
            {
              job_id: 'abc12345',
              owner: 'octo',
              repo: 'demo',
              ref: 'main',
              access_mode: 'public_api',
              languages: ['typescript'],
              file_count: 1,
              risk_count: 1,
              high_risk_count: 1,
              truncated: false,
              created_at: '2027-01-01T00:00:00Z',
            },
          ],
        });
      }
      if (url.endsWith('/api/agent/auth/status')) {
        return jsonResponse({
          recommended_model: 'github_app_oauth_pkce',
          configured: false,
          live_login_enabled: false,
          token_storage_policy: 'server_side_encrypted_per_user_session',
          frontend_token_storage: false,
          uses_demo_pat: false,
          required_env_vars: [],
          message: 'Not configured.',
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  const res = await client.investigatePublicRepository({ owner: 'octo', repo: 'demo' });
  assert.equal(res.result.access_mode, 'public_api');
  assert.equal(res.result.cached, true);
  assert.equal(res.result.files_analyzed[0].language, 'typescript');
  assert.equal(res.result.files_analyzed[0].analysis_method, 'structural_heuristic');
  assert.equal(res.result.files_analyzed[0].risky_patterns[0].severity, 'high');

  const hist = await client.fetchInvestigationHistory();
  assert.equal(hist.items.length, 1);

  const auth = await client.fetchGithubAuthStatus();
  assert.equal(auth.live_login_enabled, false);
  assert.equal(auth.uses_demo_pat, false);
});
