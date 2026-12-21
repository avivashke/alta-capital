// Remote Freebuff/Antigravity-style IDE Portal served by the Cloudflare Worker.
// Unauthenticated visitors see ONLY the Sign-In screen; API routes enforce 401 + CSRF.

export function renderRemoteHtml({ authenticated = false, user = 'Aviv', csrfToken = '', title = 'AI Pool Remote' } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${title}</title>
  <style>
    :root {
      --bg:#0b0f14; --panel:#121821; --card:#161e29; --border:#273244; --text:#e6edf3;
      --muted:#8b9bb0; --accent:#58a6ff; --ok:#3fb950; --warn:#d29922; --bad:#f85149;
    }
    * { box-sizing:border-box; }
    body { margin:0; font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; background:var(--bg); color:var(--text); font-size:13px; }
    header { display:flex; justify-content:space-between; align-items:center; padding:10px 16px; background:var(--panel); border-bottom:1px solid var(--border); gap:10px; flex-wrap:wrap; }
    header h1 { margin:0; font-size:15px; display:flex; align-items:center; gap:8px; }
    .tabs { display:flex; gap:6px; padding:8px 16px; background:var(--panel); border-bottom:1px solid var(--border); flex-wrap:wrap; }
    .tab { background:transparent; color:var(--muted); border:1px solid transparent; border-radius:6px; padding:6px 12px; cursor:pointer; font-weight:600; }
    .tab.active { background:var(--card); color:var(--accent); border-color:var(--border); }
    .pill { font-size:11px; padding:2px 8px; border-radius:999px; border:1px solid var(--border); color:var(--muted); }
    .pill.ok { color:var(--ok); border-color:rgba(63,185,80,.45); }
    .pill.warn { color:var(--warn); border-color:rgba(210,153,34,.45); }
    .pill.bad { color:var(--bad); border-color:rgba(248,81,73,.45); }
    main { max-width:1480px; margin:0 auto; padding:14px 16px; display:grid; gap:14px; }
    .pane { display:none; gap:14px; }
    .pane.active { display:grid; }
    .login-wrap { max-width:400px; margin:90px auto; background:var(--card); border:1px solid var(--border); border-radius:10px; padding:24px; }
    .grid2 { display:grid; grid-template-columns:repeat(auto-fit,minmax(440px,1fr)); gap:14px; }
    .ide-split { display:grid; grid-template-columns:300px 1fr; gap:14px; }
    @media (max-width:900px) { .ide-split { grid-template-columns:1fr; } }
    .card { background:var(--card); border:1px solid var(--border); border-radius:8px; padding:12px; overflow:hidden; }
    .card h2 { margin:0 0 10px; font-size:13px; color:var(--accent); display:flex; justify-content:space-between; align-items:center; gap:8px; }
    input, select, textarea { width:100%; background:#0b0f14; color:var(--text); border:1px solid var(--border); border-radius:6px; padding:7px 9px; font-family:inherit; font-size:12px; }
    textarea { min-height:76px; resize:vertical; font-family:ui-monospace,Consolas,monospace; }
    label { display:block; font-size:11px; color:var(--muted); margin-bottom:4px; }
    .form-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:10px; margin-bottom:10px; }
    button { background:#212936; color:var(--text); border:1px solid var(--border); border-radius:6px; padding:6px 10px; cursor:pointer; font-size:12px; }
    button:hover { border-color:var(--accent); }
    button.primary { background:#1f6feb; border-color:#388bfd; color:#fff; font-weight:600; }
    button.approve { border-color:rgba(63,185,80,.5); color:var(--ok); }
    button.reject { border-color:rgba(248,81,73,.5); color:var(--bad); }
    table { width:100%; border-collapse:collapse; font-size:12px; }
    th, td { text-align:left; padding:5px 7px; border-bottom:1px solid var(--border); vertical-align:top; }
    th { color:var(--muted); }
    pre { background:#090d12; border:1px solid var(--border); border-radius:6px; padding:10px; overflow:auto; max-height:340px; font-size:12px; line-height:1.45; margin:6px 0 0; white-space:pre-wrap; word-break:break-word; }
    .tree { max-height:440px; overflow:auto; font-family:ui-monospace,Consolas,monospace; font-size:12px; }
    .tree-item { padding:3px 6px; cursor:pointer; border-radius:4px; }
    .tree-item:hover { background:#1e2836; }
    .diff-add { color:#7ee787; } .diff-del { color:#ffa198; } .diff-hdr { color:#79c0ff; }
    .muted { color:var(--muted); }
    .row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
    .err { color:var(--bad); font-size:12px; margin-top:8px; }
  </style>
</head>
<body>
${authenticated ? appBody(user, csrfToken, title) : loginBody(title)}
</body>
</html>`;
}

function loginBody(title) {
  return `
  <div class="login-wrap">
    <h1 style="margin:0 0 6px;font-size:18px;">${title}</h1>
    <p class="muted" style="margin:0 0 16px;">Sign in to access your ASUS remote IDE, worker pool, and approval gate.</p>
    <form onsubmit="doLogin(event)">
      <label for="pw">Admin Password</label>
      <input id="pw" type="password" autocomplete="current-password" required autofocus />
      <div class="row" style="margin-top:12px;justify-content:flex-end;">
        <button class="primary" type="submit">Sign In</button>
      </div>
      <div id="loginErr" class="err"></div>
    </form>
  </div>
  <script>
    async function doLogin(e) {
      e.preventDefault();
      document.getElementById('loginErr').textContent = '';
      const res = await fetch('/api/auth/login', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ password: document.getElementById('pw').value })
      });
      if (res.ok) location.reload();
      else {
        const d = await res.json().catch(() => ({}));
        document.getElementById('loginErr').textContent = d.error || 'Invalid credentials';
      }
    }
  </script>`;
}

function appBody(user, csrfToken, title) {
  return `
  <header>
    <h1>${title} <span id="workerBadge" class="pill warn">Checking ASUS...</span></h1>
    <div class="row" style="flex:1;max-width:540px;">
      <select id="activeWs" title="Active Workspace on ASUS"></select>
    </div>
    <div class="row">
      <span class="muted"><strong>${user}</strong></span>
      <button onclick="loadAll()">Refresh</button>
      <button onclick="doLogout()">Sign Out</button>
    </div>
  </header>

  <nav class="tabs">
    <button class="tab active" onclick="showTab('agent', this)">Agent &amp; Queue</button>
    <button class="tab" onclick="showTab('files', this)">Files &amp; Editor</button>
    <button class="tab" onclick="showTab('term', this)">Terminal &amp; Dev Server</button>
    <button class="tab" onclick="showTab('gitcf', this)">GitHub &amp; Cloudflare</button>
    <button class="tab" onclick="showTab('browser', this)">Browser</button>
    <button class="tab" onclick="showTab('audit', this)">Audit Log</button>
  </nav>

  <main>
    <!-- TAB 1: AGENT & QUEUE -->
    <div id="pane-agent" class="pane active">
      <section class="card">
        <h2>AI Agent / Task Dispatcher <span class="muted">Executes in isolated git worktree on ASUS or in-browser WebLLM</span></h2>
        <form onsubmit="submitTask(event)">
          <div class="form-grid">
            <div><label>Task Kind</label><select id="tKind"><option value="dev">dev (worktree + tests + diff)</option><option value="chat">chat (prompt via model pool)</option></select></div>
            <div><label>Project</label><select id="tProject" onchange="syncRepoInput()"></select></div>
            <div><label>Repo Path</label><input id="tRepo" placeholder="c:\\Users\\aviva\\ai-pool" /></div>
            <div><label>Provider / Pool</label><select id="tProvider"><option value="">auto (best free tier)</option></select></div>
            <div><label>Test Command</label><input id="tTest" placeholder="npm test" /></div>
          </div>
          <label>Prompt / Development Goal</label>
          <textarea id="tPrompt" placeholder="Describe the feature, bugfix, or prompt..." required></textarea>
          <div class="row" style="margin-top:8px;justify-content:space-between;">
            <span id="submitMsg" class="muted"></span>
            <button class="primary" type="submit">Queue Task</button>
          </div>
        </form>
      </section>

      <div class="grid2">
        <section class="card"><h2>Task Queue <span id="qCount" class="muted"></span></h2><div id="tasks"></div></section>
        <section class="card"><h2>Live Task Logs <span id="logTitle" class="muted">Select a task</span></h2><pre id="logs">(no task selected)</pre></section>
      </div>

      <section class="card">
        <h2>Code Reviews &amp; Approval Gate <span class="muted">Merge blocked until explicit Aviv approval</span></h2>
        <div id="reviews"></div>
        <div id="diffBox" style="display:none;margin-top:10px;">
          <div class="row" style="justify-content:space-between;"><strong id="diffTitle"></strong><button onclick="document.getElementById('diffBox').style.display='none'">Close</button></div>
          <pre id="diffContent"></pre>
        </div>
      </section>

      <div class="grid2">
        <section class="card"><h2>Project Context &amp; History</h2><div id="projects"></div></section>
        <section class="card">
          <h2>Workers Pool &amp; Continuity</h2>
          <div id="workersList"></div>
          <form onsubmit="registerWorker(event)" class="row" style="margin-top:8px;">
            <input id="wName" placeholder="New worker name" style="max-width:200px;" required />
            <button class="primary" type="submit">Generate Token</button>
          </form>
          <pre id="wTokenBox" style="display:none;"></pre>
          <div id="locksHandoffs" style="margin-top:8px;"></div>
        </section>
      </div>

      <div class="grid2">
        <section class="card">
          <h2>Browser WebLLM Worker <span id="webgpuBadge" class="pill warn">Checking WebGPU...</span></h2>
          <div class="row" style="margin-bottom:8px;">
            <select id="webllmModel" style="max-width:300px;">
              <option value="Llama-3.2-1B-Instruct-q4f16_1-MLC">Llama-3.2-1B-Instruct (~0.9 GB)</option>
              <option value="Qwen2.5-1.5B-Instruct-q4f16_1-MLC">Qwen2.5-1.5B-Instruct (~1.1 GB)</option>
              <option value="Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC">Qwen2.5-Coder-3B-Instruct (~2.0 GB)</option>
              <option value="Phi-3.5-mini-instruct-q4f16_1-MLC">Phi-3.5-mini-instruct (~2.2 GB)</option>
            </select>
            <button class="primary" id="webllmLoadBtn" onclick="initWebLLM()">Load Browser Model</button>
            <button id="webllmRunBtn" onclick="runPromptInWebLLM()" disabled>Run Prompt Locally</button>
          </div>
          <div id="webllmStatus" class="muted">Idle. Falls back to ASUS/cloud workers if WebGPU unavailable.</div>
          <pre id="webllmOut" style="display:none;"></pre>
        </section>
        <section class="card">
          <h2>Manual Web AI Handoff <span class="muted">Official user sign-in links (no scraping)</span></h2>
          <div class="row">
            <button onclick="copyHandoffPrompt('https://huggingface.co/chat/')">Hugging Face Chat</button>
            <button onclick="copyHandoffPrompt('https://aistudio.google.com/')">Google AI Studio</button>
            <button onclick="copyHandoffPrompt('https://github.com/marketplace/models')">GitHub Models</button>
          </div>
          <div id="handoffCopyMsg" class="muted" style="margin-top:8px;"></div>
        </section>
      </div>
    </div>

    <!-- TAB 2: FILES & EDITOR -->
    <div id="pane-files" class="pane">
      <div class="ide-split">
        <section class="card">
          <h2>Workspace Files <button onclick="loadTree()">Reload</button></h2>
          <div class="row" style="margin-bottom:8px;">
            <input id="fSearch" placeholder="Search/grep across files..." />
            <button onclick="searchWorkspace()">Search</button>
          </div>
          <div id="fileTree" class="tree muted">Click Reload to load workspace tree.</div>
        </section>
        <section class="card">
          <h2>Editor <span id="fCurrent" class="muted">No file open</span></h2>
          <div class="row" style="margin-bottom:8px;">
            <input id="fPath" placeholder="relative/path/to/file.mjs" style="max-width:320px;" />
            <button onclick="openFile()">Open</button>
            <button class="approve" onclick="saveFile()">Save (Approval)</button>
            <button class="reject" onclick="deleteFile()">Delete (Approval)</button>
          </div>
          <textarea id="fContent" style="min-height:320px;" placeholder="File contents..."></textarea>
          <pre id="fDiffOut" style="display:none;"></pre>
        </section>
      </div>
    </div>

    <!-- TAB 3: TERMINAL & DEV SERVER -->
    <div id="pane-term" class="pane">
      <section class="card">
        <h2>Terminal &amp; One-Click Dev Actions <span class="muted">Persistent PowerShell pipe (non-PTY) · Secrets scrubbed</span></h2>
        <div class="row" style="margin-bottom:8px;">
          <button onclick="runCmd('node --version', true)">node --version</button>
          <button onclick="runCmd('git status', true)">git status</button>
          <button onclick="runCmd('npm test', false)">npm test (Approval)</button>
          <button onclick="runCmd('npm run build', false)">npm run build (Approval)</button>
          <button onclick="runSimpleAction('term.ports')">Listening Ports</button>
          <button class="approve" onclick="startShell()">Start Shell (15m)</button>
          <button class="reject" onclick="killShell()">Kill Shell</button>
          <button class="approve" onclick="startDevServer()">Start Dev Server</button>
          <button class="reject" onclick="stopDevServer()">Stop Dev Server</button>
        </div>
        <div class="row" style="margin-bottom:8px;">
          <input id="cmdInput" placeholder="Enter PowerShell command (arbitrary commands require single-use approval)..." />
          <button class="primary" onclick="runCmd(document.getElementById('cmdInput').value, false)">Run Command</button>
          <button onclick="sendStdin()">Send to Shell Stdin</button>
        </div>
        <pre id="termOut">(terminal output will appear here)</pre>
      </section>
    </div>

    <!-- TAB 4: GITHUB & CLOUDFLARE -->
    <div id="pane-gitcf" class="pane">
      <div class="grid2">
        <section class="card">
          <h2>GitHub &amp; Git Controls</h2>
          <div class="row" style="margin-bottom:8px;">
            <button onclick="runSimpleAction('git.status', 'gitOut')">Git Status</button>
            <button onclick="runSimpleAction('git.diff', 'gitOut')">Git Diff</button>
            <button onclick="runSimpleAction('git.branches', 'gitOut')">Branches</button>
            <button class="approve" onclick="gitCommit()">Commit (Approval)</button>
            <button class="approve" onclick="gitPull()">Pull (Approval)</button>
            <button class="approve" onclick="gitPush()">Push (Approval)</button>
          </div>
          <pre id="gitOut">(click Git Status to inspect)</pre>
        </section>
        <section class="card">
          <h2>Cloudflare Wrangler <span class="muted">Secret values never displayed</span></h2>
          <div class="row" style="margin-bottom:8px;">
            <button onclick="runSimpleAction('cf.status', 'cfOut')">Wrangler Whoami</button>
            <button onclick="runSimpleAction('cf.d1_list', 'cfOut')">D1 Databases</button>
            <button class="approve" onclick="cfMigrate()">D1 Migrate (Approval)</button>
            <button class="approve" onclick="cfDeploy()">Deploy Worker (Approval)</button>
          </div>
          <pre id="cfOut">(click Wrangler Whoami to inspect)</pre>
        </section>
      </div>
    </div>

    <!-- TAB 5: BROWSER -->
    <div id="pane-browser" class="pane">
      <section class="card">
        <h2>Headless ASUS Browser (Edge/Chrome CDP) <span class="muted">No credential entry · No cookie export</span></h2>
        <div class="row" style="margin-bottom:8px;">
          <input id="bUrl" placeholder="https://example.com or http://127.0.0.1:4173" value="https://ai-pool.avivashke95.workers.dev" />
          <button class="primary" onclick="browserInspect()">Inspect URL</button>
        </div>
        <div class="row" style="margin-bottom:8px;">
          <input id="bSel" placeholder="CSS selector (e.g. button#submit)" style="max-width:240px;" />
          <input id="bText" placeholder="Text to type (non-password)" style="max-width:240px;" />
          <button class="approve" onclick="browserAct('click')">Click (Approval)</button>
          <button class="approve" onclick="browserAct('type')">Type (Approval)</button>
        </div>
        <pre id="bOut">(browser DOM summary)</pre>
        <img id="bShot" style="max-width:100%;margin-top:10px;border:1px solid var(--border);border-radius:6px;display:none;" />
      </section>
    </div>

    <!-- TAB 6: AUDIT LOG -->
    <div id="pane-audit" class="pane">
      <section class="card">
        <h2>Append-Only Security &amp; Action Audit Log <button onclick="loadAudit()">Refresh</button></h2>
        <div id="auditTable"></div>
      </section>
    </div>
  </main>

  <script>
    window.__CSRF__ = ${JSON.stringify(csrfToken)};
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
    const badge = (s) => {
      const cls = /online|done|approved|merged|PASS|^1$/.test(String(s)) ? 'ok' : /queued|running|ready_for_review/.test(String(s)) ? 'warn' : /offline|fail|rejected|revoked|^0$/.test(String(s)) ? 'bad' : '';
      return '<span class="pill ' + cls + '">' + esc(s) + '</span>';
    };
    let selectedTaskId = null;
    let projectMap = {};

    function showTab(name, btn) {
      document.querySelectorAll('.pane').forEach((p) => p.classList.remove('active'));
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
      document.getElementById('pane-' + name).classList.add('active');
      if (btn) btn.classList.add('active');
      if (name === 'audit') loadAudit();
    }

    async function api(url, opts = {}) {
      const headers = { ...(opts.headers || {}) };
      if (opts.method && opts.method !== 'GET' && window.__CSRF__) headers['X-CSRF-Token'] = window.__CSRF__;
      const res = await fetch(url, { ...opts, headers });
      if (res.status === 401) { location.reload(); throw new Error('Unauthorized'); }
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || ('HTTP ' + res.status));
      return d;
    }

    function currentWorkspace() {
      return document.getElementById('activeWs').value || document.getElementById('tRepo').value.trim() || '';
    }

    async function waitAction(id) {
      for (let i = 0; i < 60; i++) {
        const d = await api('/api/actions/' + encodeURIComponent(id));
        if (d.action.status === 'done' || d.action.status === 'failed') return d.action;
        await new Promise((r) => setTimeout(r, 500));
      }
      throw new Error('Action timed out waiting for ASUS worker');
    }

    async function runPortalAction(action, payload = {}, { requireApproval = false, summary = '' } = {}) {
      const workspace = currentWorkspace();
      if (!workspace) throw new Error('Select a workspace first');
      let approvalId = null;
      if (requireApproval) {
        if (!confirm('Approve action "' + action + '" on ' + workspace + '?\\n' + (summary || JSON.stringify(payload)))) {
          throw new Error('Cancelled by user');
        }
        const apr = await api('/api/approvals', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, workspace, payload, summary: summary || action }),
        });
        approvalId = apr.approvalId;
      }
      const res = await api('/api/actions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, workspace, payload, approvalId }),
      });
      if (res.action.status === 'queued' || res.action.status === 'running') {
        return await waitAction(res.action.id);
      }
      return res.action;
    }

    async function runSimpleAction(action, outId = 'termOut') {
      const el = document.getElementById(outId);
      el.textContent = 'Running ' + action + '...';
      try {
        const a = await runPortalAction(action, {});
        if (a.error) el.textContent = 'Error: ' + a.error;
        else el.textContent = a.stdout || JSON.stringify(a.result, null, 2);
      } catch (e) { el.textContent = 'Error: ' + e.message; }
    }

    // Files & Editor
    async function loadTree() {
      const el = document.getElementById('fileTree');
      el.textContent = 'Loading...';
      try {
        const a = await runPortalAction('fs.tree', {});
        const entries = a.result?.entries || [];
        el.innerHTML = entries.map((e) => e.type === 'dir'
          ? '<div class="muted">📁 ' + esc(e.path) + '</div>'
          : '<div class="tree-item" onclick="openFile(\\'' + esc(e.path) + '\\')">📄 ' + esc(e.path) + '</div>').join('');
      } catch (e) { el.textContent = 'Error: ' + e.message; }
    }

    async function searchWorkspace() {
      const q = document.getElementById('fSearch').value.trim();
      if (!q) return;
      const el = document.getElementById('fileTree');
      el.textContent = 'Searching...';
      try {
        const a = await runPortalAction('fs.search', { query: q });
        const m = a.result?.matches || [];
        el.innerHTML = m.length ? m.map((x) => '<div class="tree-item" onclick="openFile(\\'' + esc(x.file) + '\\')"><strong>' + esc(x.file) + ':' + x.line + '</strong> ' + esc(x.text) + '</div>').join('') : '<span class="muted">No matches.</span>';
      } catch (e) { el.textContent = 'Error: ' + e.message; }
    }

    async function openFile(relPath) {
      const p = relPath || document.getElementById('fPath').value.trim();
      if (!p) return;
      document.getElementById('fPath').value = p;
      document.getElementById('fCurrent').textContent = 'Loading ' + p + '...';
      try {
        const a = await runPortalAction('fs.read', { path: p });
        if (a.error) throw new Error(a.error);
        document.getElementById('fContent').value = a.result.content || '';
        document.getElementById('fCurrent').textContent = p + ' (' + a.result.size + ' bytes)';
        document.getElementById('fDiffOut').style.display = 'none';
      } catch (e) { document.getElementById('fCurrent').textContent = 'Error: ' + e.message; }
    }

    async function saveFile() {
      const p = document.getElementById('fPath').value.trim();
      const content = document.getElementById('fContent').value;
      const a = await runPortalAction('fs.write', { path: p, content }, { requireApproval: true, summary: 'Save ' + p });
      const d = document.getElementById('fDiffOut');
      d.style.display = 'block';
      d.textContent = a.result?.diff || a.error || 'Saved';
    }

    async function deleteFile() {
      const p = document.getElementById('fPath').value.trim();
      const a = await runPortalAction('fs.delete', { path: p }, { requireApproval: true, summary: 'Delete ' + p });
      alert(a.error || ('Deleted ' + p));
      await loadTree();
    }

    // Terminal
    async function runCmd(cmd, isReadOnlyHint) {
      const el = document.getElementById('termOut');
      el.textContent = '$ ' + cmd + '\\nRunning...';
      try {
        const a = await runPortalAction('term.exec', { command: cmd }, { requireApproval: !isReadOnlyHint, summary: cmd });
        el.textContent = '$ ' + cmd + ' (exit ' + a.exitCode + ')\\n' + (a.stdout || '') + (a.stderr ? '\\n[stderr]\\n' + a.stderr : '') + (a.error && !a.stderr ? '\\n' + a.error : '');
      } catch (e) { el.textContent = 'Error: ' + e.message; }
    }
    async function startShell() { const a = await runPortalAction('term.start', {}, { requireApproval: true, summary: 'Start 15m PowerShell session' }); document.getElementById('termOut').textContent = JSON.stringify(a.result, null, 2); }
    async function killShell() { const a = await runPortalAction('term.kill', {}, { requireApproval: true, summary: 'Kill shell' }); document.getElementById('termOut').textContent = JSON.stringify(a.result, null, 2); }
    async function sendStdin() { const i = document.getElementById('cmdInput').value; const a = await runPortalAction('term.stdin', { input: i }, { requireApproval: true, summary: 'stdin: ' + i }); document.getElementById('termOut').textContent = a.result?.output || a.error || ''; }
    async function startDevServer() { const c = prompt('Dev server command:', 'npm run ui'); if (!c) return; const a = await runPortalAction('term.dev_start', { command: c }, { requireApproval: true, summary: c }); document.getElementById('termOut').textContent = JSON.stringify(a.result, null, 2); }
    async function stopDevServer() { const a = await runPortalAction('term.dev_stop', {}, { requireApproval: true, summary: 'Stop dev server' }); document.getElementById('termOut').textContent = JSON.stringify(a.result, null, 2); }

    // Git & Cloudflare
    async function gitCommit() { const m = prompt('Commit message:'); if (!m) return; const a = await runPortalAction('git.commit', { message: m }, { requireApproval: true, summary: 'git commit: ' + m }); document.getElementById('gitOut').textContent = (a.stdout || '') + '\\n' + JSON.stringify(a.result || {}); }
    async function gitPull() { const a = await runPortalAction('git.pull', {}, { requireApproval: true, summary: 'git pull --ff-only' }); document.getElementById('gitOut').textContent = a.stdout || a.stderr || a.error || 'Done'; }
    async function gitPush() {
      const branch = prompt('Confirm exact branch to push:', 'main');
      const commit = prompt('Confirm exact commit SHA (optional):', '') || undefined;
      if (!branch) return;
      const a = await runPortalAction('git.push', { branch, commit }, { requireApproval: true, summary: 'git push origin ' + branch });
      document.getElementById('gitOut').textContent = a.stdout || a.stderr || a.error || JSON.stringify(a.result);
    }
    async function cfMigrate() { const a = await runPortalAction('cf.d1_migrate', { database: 'ai-pool-db' }, { requireApproval: true, summary: 'D1 remote migrate' }); document.getElementById('cfOut').textContent = a.stdout || a.stderr || a.error; }
    async function cfDeploy() { const a = await runPortalAction('cf.deploy', {}, { requireApproval: true, summary: 'wrangler deploy' }); document.getElementById('cfOut').textContent = (a.stdout || '') + '\\n' + JSON.stringify(a.result || {}); }

    // Browser
    async function browserInspect() {
      const url = document.getElementById('bUrl').value.trim();
      document.getElementById('bOut').textContent = 'Navigating headless browser on ASUS...';
      const a = await runPortalAction('browser.inspect', { url });
      if (a.error) { document.getElementById('bOut').textContent = 'Error: ' + a.error; return; }
      document.getElementById('bOut').textContent = 'Title: ' + a.result.title + '\\nURL: ' + a.result.url + '\\nBrowser: ' + a.result.browser + '\\n\\n' + a.result.textSummary;
      const img = document.getElementById('bShot');
      if (a.result.screenshotBase64) { img.src = 'data:image/png;base64,' + a.result.screenshotBase64; img.style.display = 'block'; }
    }
    async function browserAct(type) {
      const url = document.getElementById('bUrl').value.trim();
      const selector = document.getElementById('bSel').value.trim();
      const text = document.getElementById('bText').value;
      const a = await runPortalAction('browser.act', { url, type, selector, text }, { requireApproval: true, summary: type + ' ' + selector });
      if (a.error) { document.getElementById('bOut').textContent = 'Error: ' + a.error; return; }
      document.getElementById('bOut').textContent = 'Title: ' + a.result.title + '\\n\\n' + a.result.textSummary;
      const img = document.getElementById('bShot');
      if (a.result.screenshotBase64) { img.src = 'data:image/png;base64,' + a.result.screenshotBase64; img.style.display = 'block'; }
    }

    async function loadAudit() {
      const d = await api('/api/audit');
      document.getElementById('auditTable').innerHTML = d.audit.length ? '<table><tr><th>Time</th><th>Actor</th><th>Workspace</th><th>Action</th><th>Approval</th><th>OK</th><th>Exit</th><th>Detail</th></tr>' +
        d.audit.map((r) => '<tr><td class="muted">' + new Date(r.ts).toLocaleTimeString() + '</td><td>' + esc(r.actor) + '</td><td class="muted">' + esc(r.workspace || '-') + '</td><td>' + esc(r.action) + '</td><td class="muted">' + esc(r.approval_id || '-') + '</td><td>' + badge(r.allowed) + '</td><td>' + esc(r.exit_code ?? '-') + '</td><td>' + esc(r.detail || '') + '</td></tr>').join('') + '</table>' : '<span class="muted">No audit entries.</span>';
    }

    // Existing Agent / Queue / Reviews / WebLLM functions
    function syncRepoInput() {
      const name = document.getElementById('tProject').value;
      if (projectMap[name]) {
        document.getElementById('tRepo').value = projectMap[name].repo_path || '';
        document.getElementById('activeWs').value = projectMap[name].repo_path || '';
      }
    }

    async function submitTask(e) {
      e.preventDefault();
      const msg = document.getElementById('submitMsg');
      msg.textContent = 'Submitting...';
      try {
        const res = await api('/api/tasks', {
          method:'POST', headers:{'Content-Type':'application/json'},
          body: JSON.stringify({
            kind: document.getElementById('tKind').value,
            projectName: document.getElementById('tProject').value || null,
            repoPath: document.getElementById('tRepo').value.trim() || null,
            providerPref: document.getElementById('tProvider').value || null,
            testCommand: document.getElementById('tTest').value.trim() || null,
            prompt: document.getElementById('tPrompt').value.trim(),
          })
        });
        msg.textContent = 'Queued ' + res.task.id;
        document.getElementById('tPrompt').value = '';
        selectedTaskId = res.task.id;
        await loadAll();
      } catch (err) { msg.textContent = 'Error: ' + err.message; }
    }

    async function selectTask(id) {
      selectedTaskId = id;
      document.getElementById('logTitle').textContent = id;
      const d = await api('/api/tasks/' + encodeURIComponent(id) + '/logs');
      document.getElementById('logs').textContent = d.logs.length
        ? d.logs.map((l) => '[' + new Date(l.ts).toLocaleTimeString() + '] [' + l.level + '] ' + l.message).join('\\n')
        : '(no logs yet)';
    }

    async function viewDiff(id) {
      const d = await api('/api/reviews/' + encodeURIComponent(id) + '/diff');
      document.getElementById('diffTitle').textContent = id + ' (' + d.review.branch + ')';
      document.getElementById('diffContent').innerHTML = esc(d.review.diff_text || '(empty)').split('\\n').map((line) => {
        if (line.startsWith('+') && !line.startsWith('+++')) return '<span class="diff-add">' + line + '</span>';
        if (line.startsWith('-') && !line.startsWith('---')) return '<span class="diff-del">' + line + '</span>';
        if (line.startsWith('@@') || line.startsWith('diff ')) return '<span class="diff-hdr">' + line + '</span>';
        return line;
      }).join('\\n');
      document.getElementById('diffBox').style.display = 'block';
    }

    async function approveRev(id) {
      const note = prompt('Approve ' + id + ' as Aviv? Note:', 'Approved remotely');
      if (note === null) return;
      await api('/api/reviews/' + encodeURIComponent(id) + '/approve', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ approvedBy: 'Aviv', note }) });
      await loadAll();
    }
    async function rejectRev(id) {
      const note = prompt('Reject ' + id + '? Reason:', 'Needs changes');
      if (note === null) return;
      await api('/api/reviews/' + encodeURIComponent(id) + '/reject', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ rejectedBy: 'Aviv', note }) });
      await loadAll();
    }
    async function mergeRev(id) {
      if (!confirm('Queue approved merge for ' + id + ' on ASUS?')) return;
      try { await api('/api/reviews/' + encodeURIComponent(id) + '/merge', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ actor: 'Aviv' }) }); await loadAll(); }
      catch (err) { alert(err.message); }
    }
    async function registerWorker(e) {
      e.preventDefault();
      const name = document.getElementById('wName').value.trim();
      const res = await api('/api/workers/register', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name }) });
      const box = document.getElementById('wTokenBox');
      box.style.display = 'block';
      box.textContent = 'AI_POOL_REMOTE_URL=' + location.origin + '\\nAI_POOL_WORKER_ID=' + res.workerId + '\\nAI_POOL_WORKER_TOKEN=' + res.token + '\\nAI_POOL_ALLOWED_REPOS=C:\\\\path\\\\to\\\\repo';
      document.getElementById('wName').value = '';
      await loadAll();
    }
    async function forceUnlock(lockKey) { if (!confirm('Force-release lock ' + lockKey + '?')) return; await api('/api/locks/' + encodeURIComponent(lockKey) + '/force-release', { method:'POST' }); await loadAll(); }
    async function doLogout() { await api('/api/auth/logout', { method:'POST' }); location.reload(); }

    let webllmEngine = null;
    (function checkWebGpu() {
      const b = document.getElementById('webgpuBadge');
      if (navigator.gpu) { b.className = 'pill ok'; b.textContent = 'WebGPU Available'; }
      else { b.className = 'pill bad'; b.textContent = 'WebGPU Unavailable (fallback active)'; document.getElementById('webllmLoadBtn').disabled = true; }
    })();
    async function initWebLLM() {
      const st = document.getElementById('webllmStatus'); const modelId = document.getElementById('webllmModel').value;
      st.textContent = 'Loading MLC WebLLM (' + modelId + ')...';
      try {
        const webllm = await import('https://esm.run/@mlc-ai/web-llm');
        webllmEngine = await webllm.CreateMLCEngine(modelId, { initProgressCallback: (p) => { st.textContent = p.text || ('Loading: ' + Math.round((p.progress || 0) * 100) + '%'); } });
        st.textContent = 'WebLLM ready: ' + modelId; document.getElementById('webllmRunBtn').disabled = false;
      } catch (err) { st.textContent = 'WebLLM unavailable (' + err.message + ')'; }
    }
    async function runPromptInWebLLM() {
      if (!webllmEngine) return;
      const prompt = document.getElementById('tPrompt').value.trim(); if (!prompt) return;
      const modelId = document.getElementById('webllmModel').value;
      const created = await api('/api/tasks', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ kind:'chat', projectName: document.getElementById('tProject').value || null, prompt, providerPref:'webllm', modelPref:modelId }) });
      const reply = await webllmEngine.chat.completions.create({ messages: [{ role:'user', content: prompt }], max_tokens: 512 });
      const text = reply.choices?.[0]?.message?.content || '';
      document.getElementById('webllmOut').style.display = 'block'; document.getElementById('webllmOut').textContent = text;
      await api('/api/tasks/' + encodeURIComponent(created.task.id) + '/browser-complete', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ workerId:'browser-webllm', model:modelId, resultSummary:text.slice(0,2000) }) });
      await loadAll();
    }
    async function copyHandoffPrompt(url) {
      const prompt = document.getElementById('tPrompt').value.trim() || '(no prompt entered)';
      try { await navigator.clipboard.writeText(prompt); } catch {}
      document.getElementById('handoffCopyMsg').textContent = 'Prompt copied. Opening ' + url;
      window.open(url, '_blank', 'noopener,noreferrer');
    }

    async function loadAll() {
      const d = await api('/api/overview');
      if (d.csrfToken) window.__CSRF__ = d.csrfToken;
      const now = Date.now();
      const w = d.workers[0];
      const wb = document.getElementById('workerBadge');
      if (w && now - w.last_seen_at < 60_000) { wb.className = 'pill ok'; wb.textContent = 'ASUS Online (' + w.host + ')'; }
      else { wb.className = 'pill bad'; wb.textContent = w ? ('ASUS Offline (' + Math.round((now - w.last_seen_at)/1000) + 's ago)') : 'ASUS Worker Offline'; }

      const provSel = document.getElementById('tProvider'); const curProv = provSel.value;
      const provs = w ? JSON.parse(w.providers_json || '[]') : [];
      provSel.innerHTML = '<option value="">auto (best free tier)</option>' + provs.map((p) => '<option value="' + esc(p) + '">' + esc(p) + '</option>').join('');
      provSel.value = curProv;

      const projSel = document.getElementById('tProject'); const curProj = projSel.value;
      const wsSel = document.getElementById('activeWs'); const curWs = wsSel.value;
      projectMap = {};
      for (const p of d.projects) projectMap[p.name] = p;
      projSel.innerHTML = '<option value="">(manual repo)</option>' + d.projects.map((p) => '<option value="' + esc(p.name) + '">' + esc(p.name) + '</option>').join('');
      projSel.value = curProj;
      wsSel.innerHTML = (d.projects.length ? d.projects : [{ name: 'ai-pool', repo_path: 'c:\\\\Users\\\\aviva\\\\ai-pool' }]).map((p) => '<option value="' + esc(p.repo_path) + '">' + esc(p.name) + ' (' + esc(p.repo_path) + ')</option>').join('');
      if (curWs) wsSel.value = curWs;

      document.getElementById('qCount').textContent = d.tasks.length + ' recent';
      document.getElementById('tasks').innerHTML = d.tasks.length ? '<table><tr><th>ID</th><th>Kind</th><th>Status</th><th>Model</th><th>Prompt</th></tr>' +
        d.tasks.slice(0, 12).map((t) => '<tr style="cursor:pointer" onclick="selectTask(\\'' + esc(t.id) + '\\')"><td class="muted">' + esc(t.id) + '</td><td>' + esc(t.kind) + '</td><td>' + badge(t.status) + '</td><td>' + esc(t.provider_used ? t.provider_used + '/' + t.model_used : (t.provider_pref || 'auto')) + '</td><td>' + esc(t.title) + '</td></tr>').join('') + '</table>' : '<span class="muted">No tasks yet.</span>';

      document.getElementById('reviews').innerHTML = d.reviews.length ? '<table><tr><th>Task</th><th>Branch</th><th>Tests</th><th>State</th><th>Approved By</th><th>Actions</th></tr>' +
        d.reviews.map((r) => '<tr><td><strong>' + esc(r.task_id) + '</strong><div class="muted">' + esc(r.summary_md || '') + '</div></td><td><code>' + esc(r.branch) + '</code></td><td>' + badge(r.tests_passed ? 'PASS' : 'FAIL') + '</td><td>' + badge(r.state) + '</td><td>' + esc(r.approved_by || '-') + '</td><td class="row"><button onclick="viewDiff(\\'' + esc(r.task_id) + '\\')">Diff</button>' + (r.state !== 'merged' ? '<button class="approve" onclick="approveRev(\\'' + esc(r.task_id) + '\\')">Approve</button><button class="reject" onclick="rejectRev(\\'' + esc(r.task_id) + '\\')">Reject</button><button onclick="mergeRev(\\'' + esc(r.task_id) + '\\')">Merge</button>' : '') + '</td></tr>').join('') + '</table>' : '<span class="muted">No reviews yet.</span>';

      document.getElementById('projects').innerHTML = d.projects.length ? d.projects.map((p) => {
        const decs = JSON.parse(p.decisions_json || '[]'); const hist = JSON.parse(p.history_json || '[]');
        return '<div style="margin-bottom:8px;border-bottom:1px solid var(--border);padding-bottom:6px;"><strong>' + esc(p.name) + '</strong> <span class="muted">' + esc(p.repo_path) + '</span><div class="muted">' + esc(p.summary || '') + '</div>' + (decs.length ? '<div><strong>Decisions:</strong> ' + decs.slice(-2).map((x) => esc(x.text || x)).join(' · ') + '</div>' : '') + (hist.length ? '<div class="muted"><strong>History:</strong> ' + hist.slice(-2).map((x) => esc(x.content || x)).join(' · ') + '</div>' : '') + '</div>';
      }).join('') : '<span class="muted">No projects synced yet.</span>';

      const wMap = {}; for (const x of d.workers) wMap[x.worker_id] = x;
      const allW = [...d.workers];
      for (const rw of (d.registeredWorkers || [])) { if (!wMap[rw.worker_id]) allW.push({ worker_id: rw.worker_id, name: rw.name, host: '-', providers_json: '[]', last_seen_at: 0, revoked: rw.revoked }); }
      document.getElementById('workersList').innerHTML = allW.length ? '<table><tr><th>Worker</th><th>Host</th><th>Providers</th><th>Status</th></tr>' +
        allW.map((x) => {
          const online = x.last_seen_at && (now - x.last_seen_at < 60_000);
          return '<tr><td><strong>' + esc(x.name || x.worker_id) + '</strong></td><td>' + esc(x.host || '-') + '</td><td>' + esc(JSON.parse(x.providers_json || '[]').join(', ') || '-') + '</td><td>' + badge(x.revoked ? 'revoked' : (online ? 'online' : 'offline')) + '</td></tr>';
        }).join('') + '</table>' : '<span class="muted">No workers.</span>';

      const locksHtml = (d.locks || []).length ? '<table><tr><th>Lock</th><th>Owner</th><th>Fence</th><th>Action</th></tr>' +
        d.locks.map((l) => '<tr><td><code>' + esc(l.lock_key) + '</code></td><td>' + esc(l.owner_worker_id) + '</td><td>#' + esc(l.fencing_token) + '</td><td><button class="reject" onclick="forceUnlock(\\'' + esc(l.lock_key) + '\\')">Force Release</button></td></tr>').join('') + '</table>' : '';
      const hoHtml = (d.handoffs || []).length ? '<table style="margin-top:6px;"><tr><th>Task</th><th>Ver</th><th>Next Step</th></tr>' +
        d.handoffs.slice(0, 5).map((h) => '<tr><td>' + esc(h.task_id) + '</td><td>v' + esc(h.version) + '</td><td>' + esc(JSON.parse(h.bundle_json || '{}').nextStep || '-') + '</td></tr>').join('') + '</table>' : '';
      document.getElementById('locksHandoffs').innerHTML = locksHtml + hoHtml;

      if (selectedTaskId) await selectTask(selectedTaskId);
    }

    loadAll();
    setInterval(loadAll, 4000);
  </script>`;
}
