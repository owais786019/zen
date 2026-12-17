import type { CatalogModel } from "./openai.ts";

export const PAGE_CATALOG_NOTICE = "The model catalog is unavailable right now; try again shortly.";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const STYLE = `
  :root {
    color-scheme: light dark;
    --bg: #f5f6f3;
    --panel: #ffffff;
    --ink: #121814;
    --muted: #5c6761;
    --line: #dde2dc;
    --accent: #0a7a55;
    --accent-soft: #e6f4ee;
    --code-bg: #111713;
    --code-ink: #e8f0ea;
    --radius: 10px;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    --sans: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0c110e;
      --panel: #131a16;
      --ink: #edf3ee;
      --muted: #9aa8a0;
      --line: #26322b;
      --accent: #3fd39b;
      --accent-soft: #142b21;
      --code-bg: #070b08;
      --code-ink: #dce9e0;
    }
  }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--ink);
    font: 16px/1.6 var(--sans);
    -webkit-font-smoothing: antialiased;
  }
  a { color: var(--accent); }
  .wrap { max-width: 1080px; margin: 0 auto; padding: 0 1.25rem 3.5rem; }
  .topbar {
    display: flex; align-items: center; justify-content: space-between; gap: 1rem;
    padding: 1.25rem 0; border-bottom: 1px solid var(--line);
  }
  .brand { display: flex; align-items: center; gap: 0.6rem; font-weight: 700; letter-spacing: -0.01em; }
  .mark {
    width: 1.6rem; height: 1.6rem; border-radius: 7px; display: grid; place-items: center;
    background: var(--accent); color: var(--bg); font: 700 0.85rem/1 var(--mono);
  }
  .pill {
    display: inline-flex; align-items: center; gap: 0.5rem;
    padding: 0.35rem 0.7rem; border: 1px solid var(--line); border-radius: 999px;
    background: var(--panel); color: var(--muted); font-size: 0.78rem;
  }
  .dot { width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
  .hero { padding: 3.5rem 0 2.5rem; max-width: 46rem; }
  .eyebrow { margin: 0 0 0.75rem; color: var(--accent); font: 600 0.75rem/1.4 var(--mono); letter-spacing: 0.1em; text-transform: uppercase; }
  h1 { margin: 0 0 1rem; font-size: clamp(2.1rem, 5vw, 3.3rem); line-height: 1.08; letter-spacing: -0.035em; text-wrap: balance; }
  h2 { margin: 0; font-size: 1.1rem; letter-spacing: -0.015em; }
  .lede { margin: 0 0 1.5rem; color: var(--muted); font-size: 1.05rem; max-width: 40rem; }
  .endpoint {
    display: inline-flex; flex-wrap: wrap; align-items: center; gap: 0.6rem;
    padding: 0.5rem 0.6rem 0.5rem 0.85rem; background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius);
  }
  .endpoint code { font: 500 0.875rem/1.4 var(--mono); overflow-wrap: anywhere; }
  .grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); margin: 0 0 2.75rem; }
  .card {
    padding: 1.1rem 1.15rem; background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius);
  }
  .card h3 { margin: 0 0 0.35rem; font-size: 0.82rem; color: var(--muted); font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; }
  .card p { margin: 0; font-size: 0.92rem; }
  .card .value { font: 600 1.35rem/1.3 var(--mono); letter-spacing: -0.02em; }
  section { margin: 0 0 2.75rem; }
  .head { display: flex; align-items: baseline; justify-content: space-between; gap: 1rem; margin-bottom: 0.9rem; }
  .count { color: var(--muted); font: 500 0.85rem/1 var(--mono); }
  .models {
    list-style: none; margin: 0; padding: 0; overflow: hidden;
    background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius);
  }
  .row {
    display: flex; align-items: center; gap: 0.75rem;
    padding: 0.65rem 0.9rem; border-bottom: 1px solid var(--line);
    transition: background-color 140ms ease;
  }
  .row:last-child { border-bottom: 0; }
  .row:hover { background: var(--accent-soft); }
  .row .id { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; font: 500 0.9rem/1.5 var(--mono); }
  .badge {
    flex: none; padding: 0.12rem 0.45rem; border-radius: 999px;
    background: var(--accent); color: var(--bg);
    font: 700 0.66rem/1.5 var(--mono); letter-spacing: 0.06em;
  }
  .notice {
    margin: 0; padding: 1rem 1.1rem; background: var(--panel);
    border: 1px dashed var(--line); border-radius: var(--radius); color: var(--muted);
  }
  button {
    flex: none; font: 500 0.8rem/1 var(--sans); cursor: pointer;
    min-inline-size: 2.75rem; min-block-size: 2.75rem;
    padding: 0.4rem 0.75rem; color: var(--ink);
    background: var(--panel); border: 1px solid var(--line); border-radius: 8px;
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 140ms ease;
  }
  button:hover { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); }
  button:active { transform: scale(0.96); }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .examples { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); }
  .example { background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; }
  .example-head { display: flex; align-items: center; justify-content: space-between; padding: 0.65rem 0.9rem; border-bottom: 1px solid var(--line); }
  .example-head span { color: var(--muted); font: 600 0.78rem/1.4 var(--mono); }
  .example .body { padding: 0.85rem 0.9rem 0.9rem; }
  .label { display: block; margin: 0 0 0.45rem; color: var(--muted); font-size: 0.78rem; }
  pre {
    margin: 0 0 0.75rem; padding: 0.9rem; overflow-x: auto;
    background: var(--code-bg); color: var(--code-ink); border-radius: 8px;
    font: 0.82rem/1.65 var(--mono);
  }
  pre:last-of-type { margin-bottom: 0; }
  code { font-family: var(--mono); }
  .field > code {
    display: inline-block; padding: 0.2rem 0.45rem; border: 1px solid var(--line);
    border-radius: 6px; background: var(--panel); overflow-wrap: anywhere;
  }
  .status { min-height: 1.5em; margin: 0.65rem 0 0; color: var(--muted); font-size: 0.85rem; }
  footer {
    margin-top: 2.5rem; padding-top: 1.25rem; border-top: 1px solid var(--line);
    color: var(--muted); font-size: 0.85rem;
  }
  @media (prefers-reduced-motion: reduce) {
    html { scroll-behavior: auto; }
    *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; }
    .row, button { transition-property: background-color, border-color, color; }
    button:active { transform: none; }
  }
`;

const SCRIPT = `
(function () {
  var status = document.querySelector('p[role="status"]');
  var lastMessage = '';
  function say(text) {
    if (!status) return;
    var message = text === lastMessage ? text + '\\u00a0' : text;
    lastMessage = message;
    status.textContent = message;
  }
  document.addEventListener('click', function (event) {
    try {
      var target = event.target;
      var button = target && target.closest ? target.closest('button[data-copy]') : null;
      if (!button) return;
      var text = button.getAttribute('data-copy') || '';
      if (!navigator.clipboard) { say('Select the text and copy it manually'); return; }
      navigator.clipboard.writeText(text).then(
        function () { say('Copied'); },
        function () { say('Select the text and copy it manually'); }
      );
    } catch (error) {
      say('Select the text and copy it manually');
    }
  });
})();
`;

export function renderModelsPage(models: CatalogModel[], baseUrl: string, notice?: string): string {
  const ordered = [...models].sort((a, b) => Number(b.free) - Number(a.free) || a.id.localeCompare(b.id));
  const safeBase = escapeHtml(baseUrl);
  const example = `curl ${baseUrl}/chat/completions \\\n  -H 'content-type: application/json' \\\n  -d '{"model":"<model-id>","messages":[{"role":"user","content":"Say hi"}]}'`;
  const safeExample = escapeHtml(example);
  const anthropicExample = `curl ${baseUrl}/messages \\\n  -H 'content-type: application/json' \\\n  -H 'anthropic-version: 2023-06-01' \\\n  -d '{"model":"big-pickle","max_tokens":1024,"messages":[{"role":"user","content":"Say hi"}]}'`;
  const safeAnthropic = escapeHtml(anthropicExample);
  const claudeEnv = `export ANTHROPIC_BASE_URL=${baseUrl.replace(/\/v1$/, "")}\nexport ANTHROPIC_API_KEY=local\nexport ANTHROPIC_MODEL=big-pickle`;
  const safeClaudeEnv = escapeHtml(claudeEnv);

  const rows = ordered.map((model) => {
    const id = escapeHtml(model.id);
    const badge = model.free ? '<span class="badge">FREE</span>' : "";
    return `        <li class="row"><code class="id">${id}</code>${badge}<button type="button" data-copy="${id}" aria-label="Copy ${id}">Copy</button></li>`;
  }).join("\n");

  const listing = notice !== undefined
    ? `      <p class="notice">${escapeHtml(notice)}</p>`
    : `      <ul class="models">\n${rows}\n      </ul>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>zen-bridge — local OpenCode Zen gateway</title>
  <meta name="description" content="Local OpenAI- and Anthropic-compatible gateway for OpenCode Zen models, with Claude Code tool support.">
  <style>${STYLE}</style>
</head>
<body>
  <div class="wrap">
    <header class="topbar">
      <div class="brand"><span class="mark" aria-hidden="true">Z</span>zen-bridge</div>
      <span class="pill"><span class="dot" aria-hidden="true"></span>Local gateway</span>
    </header>

    <main>
      <section class="hero" aria-labelledby="hero-heading">
        <p class="eyebrow">OpenAI + Anthropic compatible</p>
        <h1 id="hero-heading">Your local gateway to OpenCode Zen.</h1>
        <p class="lede">One loopback endpoint for chat models, streaming responses, and Claude Code tool calls — backed by your OpenCode Zen session.</p>
        <div class="endpoint">
          <code>${safeBase}</code>
          <button type="button" data-copy="${safeBase}" aria-label="Copy base URL">Copy URL</button>
        </div>
      </section>

      <section class="grid" aria-label="Highlights">
        <div class="card">
          <h3>Models</h3>
          <p class="value">${ordered.length}</p>
          <p>Available in the live catalog</p>
        </div>
        <div class="card">
          <h3>Endpoints</h3>
          <p>/v1/chat/completions<br>/v1/messages<br>/v1/responses</p>
        </div>
        <div class="card">
          <h3>Tool support</h3>
          <p>Claude Code Bash, Edit, Read, Write and more when <code>ZEN_BRIDGE_ENABLE_TOOLS=1</code> is set.</p>
        </div>
      </section>

      <section aria-labelledby="models-heading">
        <div class="head">
          <h2 id="models-heading">Models</h2>
          <span class="count">${ordered.length} total</span>
        </div>
${listing}
        <p role="status" aria-live="polite" class="status"></p>
      </section>

      <section aria-labelledby="connect-heading">
        <div class="head">
          <h2 id="connect-heading">Connect</h2>
        </div>
        <div class="examples">
          <div class="example">
            <div class="example-head"><span>OpenAI chat</span><button type="button" data-copy="${safeExample}" aria-label="Copy chat request example">Copy</button></div>
            <div class="body">
              <pre><code>${safeExample}</code></pre>
            </div>
          </div>
          <div class="example">
            <div class="example-head"><span>Anthropic messages</span><button type="button" data-copy="${safeAnthropic}" aria-label="Copy messages request example">Copy</button></div>
            <div class="body">
              <pre><code>${safeAnthropic}</code></pre>
            </div>
          </div>
          <div class="example">
            <div class="example-head"><span>Claude Code</span><button type="button" data-copy="${safeClaudeEnv}" aria-label="Copy Claude Code environment">Copy</button></div>
            <div class="body">
              <span class="label">Environment for your Claude Code shell</span>
              <pre><code>${safeClaudeEnv}</code></pre>
            </div>
          </div>
        </div>
      </section>
    </main>

    <footer>
      <p>The free flag comes from the upstream <code>cost.text.input.price === 0</code>. The catalog is fetched when this page loads. Traffic stays on this machine.</p>
    </footer>
  </div>
  <script>${SCRIPT}</script>
</body>
</html>
`;
}
