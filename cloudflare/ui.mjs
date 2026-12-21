// Remote Freebuff/Antigravity-style UI served by the Cloudflare Worker.
// Unauthenticated visitors see ONLY the Sign-In screen; API routes enforce 401.

export function renderRemoteHtml({ authenticated = false, user = 'Aviv', title = 'AI Pool Remote' } = {}) {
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
    body { margin:0; font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; background:var(--bg); color:var(--text); font-size:14px; }
    header { display:flex; justify-content:space-between; align-items:center; padding:12px 20px; background:var(--panel); border-bottom:1px solid var(--border); gap:12px; flex-wrap:wrap; }
    header h1 { margin:0; font-size:16px; display:flex; align-items:center; gap:10px; }
    .pill { font-size:11px; padding:2px 8px; border-radius:999px; border:1px solid var(--border); color:var(--muted); }
    .pill.ok { color:var(--ok); border-color:rgba(63,185,80,.45); }
    .pill.warn { color:var(--warn); border-color:rgba(210,153,34,.45); }
    .pill.bad { color:var(--bad); border-color:rgba(248,81,73,.45); }
    main { max-width:1440px; margin:0 auto; padding:16px 20px; display:grid; gap:16px; }
    .login-wrap { max-width:400px; margin:90px auto; background:var(--card); border:1px solid var(--border); border-radius:10px; padding:24px; }
    .grid2 { display:grid; grid-template-columns:repeat(auto-fit,minmax(460px,1fr)); gap:16px; }
    .card { background:var(--card); border:1px solid var(--border); border-radius:8px; padding:14px; overflow:hidden; }
    .card h2 { margin:0 0 10px; font-size:14px; color:var(--accent); display:flex; justify-content:space-between; align-items:center; }
    input, select, textarea { width:100%; background:#0b0f14; color:var(--text); border:1px solid var(--border); border-radius:6px; padding:8px 10px; font-family:inherit; font-size:13px; }
    textarea { min-height:76px; resize:vertical; }
    label { display:block; font-size:12px; color:var(--muted); margin-bottom:4px; }
    .form-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:10px; margin-bottom:10px; }
    button { background:#212936; color:var(--text); border:1px solid var(--border); border-radius:6px; padding:7px 12px; cursor:pointer; font-size:12px; }
    button:hover { border-color:var(--accent); }
    button.primary { background:#1f6feb; border-color:#388bfd; color:#fff; font-weight:600; }
    button.approve { border-color:rgba(63,185,80,.5); color:var(--ok); }
    button.reject { border-color:rgba(248,81,73,.5); color:var(--bad); }
    table { width:100%; border-collapse:collapse; font-size:12px; }
    th, td { text-align:left; padding:6px 8px; border-bottom:1px solid var(--border); vertical-align:top; }
    th { color:var(--muted); }
    pre { background:#090d12; border:1px solid var(--border); border-radius:6px; padding:10px; overflow:auto; max-height:320px; font-size:12px; line-height:1.45; margin:8px 0 0; }
    .diff-add { color:#7ee787; } .diff-del { color:#ffa198; } .diff-hdr { color:#79c0ff; }
    .muted { color:var(--muted); }
    .row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
    .err { color:var(--bad); font-size:12px; margin-top:8px; }
  </style>
</head>
<body>
${authenticated ? appBody(user, title) : loginBody(title)}
</body>
</html>`;
}

function loginBody(title) {
  return `
  <div class="login-wrap">
    <h1 style="margin:0 0 6px;font-size:18px;">${title}</h1>
    <p class="muted" style="margin:0 0 16px;">Sign in to access your ASUS dev worker, queue, and approval gate.</p>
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

function appBody(user, title) {
  return `
  <header>
    <h1>${title} <span id="workerBadge" class="pill warn">Checking ASUS worker...</span></h1>
    <div class="row">
      <span class="muted">Signed in as <strong>${user}</strong></span>
      <button onclick="loadAll()">Refresh</button>
      <button onclick="doLogout()">Sign Out</button>
    </div>
  </header>
  <main>
    <section class="card">
      <h2>Dispatch Task to ASUS Worker <span class="muted">Executes locally in isolated git worktree</span></h2>
      <form onsubmit="submitTask(event)">
        <div class="form-grid">
          <div>
            <label>Task Kind</label>
            <select id="tKind">
              <option value="dev">dev (worktree + tests + diff)</option>
              <option value="chat">chat (prompt via model pool)</option>
            </select>
          </div>
          <div>
            <label>Project / Repo</label>
            <select id="tProject" onchange="syncRepoInput()"></select>
          </div>
          <div>
            <label>Repo Path (on ASUS)</label>
            <input id="tRepo" placeholder="c:\\Users\\aviva\\..." />
          </div>
          <div>
            <label>Provider / Model Pool</label>
            <select id="tProvider"><option value="">auto (best available free tier)</option></select>
          </div>
          <div>
            <label>Test Command (optional)</label>
            <input id="tTest" placeholder="npm test" />
          </div>
        </div>
        <label>Prompt / Development Goal</label>
        <textarea id="tPrompt" placeholder="Describe the feature, fix, or prompt..." required></textarea>
        <div class="row" style="margin-top:10px;justify-content:space-between;">
          <span id="submitMsg" class="muted"></span>
          <button class="primary" type="submit">Queue Task</button>
        </div>
      </form>
    </section>

    <div class="grid2">
      <section class="card">
        <h2>Task Queue <span id="qCount" class="muted"></span></h2>
        <div id="tasks"></div>
      </section>
      <section class="card">
        <h2>Live Task Logs <span id="logTitle" class="muted">Select a task</span></h2>
        <pre id="logs">(no task selected)</pre>
      </section>
    </div>

    <section class="card">
      <h2>Code Reviews &amp; Approval Gate <span class="muted">Merge blocked until explicit Aviv approval</span></h2>
      <div id="reviews"></div>
      <div id="diffBox" style="display:none;margin-top:10px;">
        <div class="row" style="justify-content:space-between;">
          <strong id="diffTitle"></strong>
          <button onclick="document.getElementById('diffBox').style.display='none'">Close</button>
        </div>
        <pre id="diffContent"></pre>
      </div>
    </section>

    <section class="card">
      <h2>Project Context &amp; History</h2>
      <div id="projects"></div>
    </section>

    <section class="card">
      <h2>Workers Pool &amp; Enrolment <span class="muted">Per-worker tokens, capabilities &amp; online status</span></h2>
      <div id="workersList"></div>
      <form onsubmit="registerWorker(event)" class="row" style="margin-top:10px;">
        <input id="wName" placeholder="New worker name (e.g. desktop-win)" style="max-width:260px;" required />
        <button class="primary" type="submit">Generate Worker Token</button>
      </form>
      <pre id="wTokenBox" style="display:none;"></pre>
    </section>

    <section class="card">
      <h2>Smart Locks &amp; Continuity Handoffs <span class="muted">Lease locks, fencing tokens &amp; versioned handoff bundles</span></h2>
      <div id="locksHandoffs"></div>
    </section>

    <div class="grid2">
      <section class="card">
        <h2>Browser WebLLM Worker <span id="webgpuBadge" class="pill warn">Checking WebGPU...</span></h2>
        <div class="form-grid">
          <div>
            <label>WebLLM Model (Zero API Cost, local WebGPU)</label>
            <select id="webllmModel">
              <option value="Llama-3.2-1B-Instruct-q4f16_1-MLC">Llama-3.2-1B-Instruct (~0.9 GB)</option>
              <option value="Qwen2.5-1.5B-Instruct-q4f16_1-MLC">Qwen2.5-1.5B-Instruct (~1.1 GB)</option>
              <option value="Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC">Qwen2.5-Coder-3B-Instruct (~2.0 GB)</option>
              <option value="Phi-3.5-mini-instruct-q4f16_1-MLC">Phi-3.5-mini-instruct (~2.2 GB)</option>
            </select>
          </div>
        </div>
        <div class="row">
          <button class="primary" id="webllmLoadBtn" onclick="initWebLLM()">Load Browser Model</button>
          <button id="webllmRunBtn" onclick="runPromptInWebLLM()" disabled>Run Prompt Locally in Browser</button>
        </div>
        <div id="webllmStatus" class="muted" style="margin-top:8px;">Idle. Falls back to ASUS/cloud workers if WebGPU is unavailable.</div>
        <pre id="webllmOut" style="display:none;"></pre>
      </section>

      <section class="card">
        <h2>Manual Web AI Handoff <span class="muted">Official user sign-in links only (no scraping)</span></h2>
        <p class="muted" style="margin:0 0 8px;">Copy the prompt above and open in an official web AI using your own account:</p>
        <div class="row">
          <button onclick="copyHandoffPrompt('https://huggingface.co/chat/')">Hugging Face Chat</button>
          <button onclick="copyHandoffPrompt('https://aistudio.google.com/')">Google AI Studio</button>
          <button onclick="copyHandoffPrompt('https://github.com/marketplace/models')">GitHub Models</button>
        </div>
        <div id="handoffCopyMsg" class="muted" style="margin-top:8px;"></div>
      </section>
    </div>
  </main>

  <script>
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
    const badge = (s) => {
      const cls = /online|done|approved|merged|PASS/.test(s) ? 'ok' : /queued|running|ready_for_review/.test(s) ? 'warn' : /offline|fail|rejected/.test(s) ? 'bad' : '';
      return '<span class="pill ' + cls + '">' + esc(s) + '</span>';
    };
    let selectedTaskId = null;
    let projectMap = {};

    async function api(url, opts) {
      const res = await fetch(url, opts);
      if (res.status === 401) { location.reload(); throw new Error('Unauthorized'); }
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || ('HTTP ' + res.status));
      return d;
    }

    function syncRepoInput() {
      const name = document.getElementById('tProject').value;
      if (projectMap[name]) document.getElementById('tRepo').value = projectMap[name].repo_path || '';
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
      } catch (err) {
        msg.textContent = 'Error: ' + err.message;
      }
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
      await api('/api/reviews/' + encodeURIComponent(id) + '/approve', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ approvedBy: 'Aviv', note })
      });
      await loadAll();
    }

    async function rejectRev(id) {
      const note = prompt('Reject ' + id + '? Reason:', 'Needs changes');
      if (note === null) return;
      await api('/api/reviews/' + encodeURIComponent(id) + '/reject', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ rejectedBy: 'Aviv', note })
      });
      await loadAll();
    }

    async function mergeRev(id) {
      if (!confirm('Queue approved merge for ' + id + ' on ASUS?')) return;
      try {
        await api('/api/reviews/' + encodeURIComponent(id) + '/merge', {
          method:'POST', headers:{'Content-Type':'application/json'},
          body: JSON.stringify({ actor: 'Aviv' })
        });
        await loadAll();
      } catch (err) {
        alert(err.message);
      }
    }

    async function doLogout() {
      await fetch('/api/auth/logout', { method:'POST' });
      location.reload();
    }

    async function loadAll() {
      const d = await api('/api/overview');
      const now = Date.now();
      const w = d.workers[0];
      const wb = document.getElementById('workerBadge');
      if (w && now - w.last_seen_at < 60_000) {
        wb.className = 'pill ok';
        wb.textContent = 'ASUS Online (' + w.host + ')';
      } else {
        wb.className = 'pill bad';
        wb.textContent = w ? ('ASUS Offline (last seen ' + Math.round((now - w.last_seen_at)/1000) + 's ago)') : 'ASUS Worker Offline';
      }

      // Populate provider dropdown from active worker
      const provSel = document.getElementById('tProvider');
      const curProv = provSel.value;
      const provs = w ? JSON.parse(w.providers_json || '[]') : [];
      provSel.innerHTML = '<option value="">auto (best available free tier)</option>' +
        provs.map((p) => '<option value="' + esc(p) + '">' + esc(p) + '</option>').join('');
      provSel.value = curProv;

      // Populate project dropdown
      const projSel = document.getElementById('tProject');
      const curProj = projSel.value;
      projectMap = {};
      for (const p of d.projects) projectMap[p.name] = p;
      projSel.innerHTML = '<option value="">(manual repo path)</option>' +
        d.projects.map((p) => '<option value="' + esc(p.name) + '">' + esc(p.name) + '</option>').join('');
      projSel.value = curProj;

      document.getElementById('qCount').textContent = d.tasks.length + ' recent';
      document.getElementById('tasks').innerHTML = d.tasks.length ? '<table><tr><th>ID</th><th>Kind</th><th>Status</th><th>Model</th><th>Prompt</th></tr>' +
        d.tasks.slice(0, 15).map((t) => '<tr style="cursor:pointer" onclick="selectTask(\\'' + esc(t.id) + '\\')">' +
          '<td class="muted">' + esc(t.id) + '</td><td>' + esc(t.kind) + '</td><td>' + badge(t.status) + '</td>' +
          '<td>' + esc(t.provider_used ? t.provider_used + '/' + t.model_used : (t.provider_pref || 'auto')) + '</td>' +
          '<td>' + esc(t.title) + '</td></tr>').join('') + '</table>' : '<span class="muted">No tasks queued yet.</span>';

      document.getElementById('reviews').innerHTML = d.reviews.length ? '<table><tr><th>Task</th><th>Branch</th><th>Tests</th><th>State</th><th>Approved By</th><th>Actions</th></tr>' +
        d.reviews.map((r) => '<tr><td><strong>' + esc(r.task_id) + '</strong><div class="muted">' + esc(r.summary_md || '') + '</div></td>' +
          '<td><code>' + esc(r.branch) + '</code></td><td>' + badge(r.tests_passed ? 'PASS' : 'FAIL') + '</td><td>' + badge(r.state) + '</td>' +
          '<td>' + esc(r.approved_by || '-') + '</td><td class="row">' +
          '<button onclick="viewDiff(\\'' + esc(r.task_id) + '\\')">Diff</button>' +
          (r.state !== 'merged' ? '<button class="approve" onclick="approveRev(\\'' + esc(r.task_id) + '\\')">Approve</button><button class="reject" onclick="rejectRev(\\'' + esc(r.task_id) + '\\')">Reject</button><button onclick="mergeRev(\\'' + esc(r.task_id) + '\\')">Merge</button>' : '') +
          '</td></tr>').join('') + '</table>' : '<span class="muted">No reviews yet.</span>';

      document.getElementById('projects').innerHTML = d.projects.length ? d.projects.map((p) => {
        const decs = JSON.parse(p.decisions_json || '[]');
        const hist = JSON.parse(p.history_json || '[]');
        return '<div style="margin-bottom:10px;border-bottom:1px solid var(--border);padding-bottom:8px;"><strong>' + esc(p.name) + '</strong> <span class="muted">' + esc(p.repo_path) + '</span>' +
          '<div class="muted">' + esc(p.summary || '') + '</div>' +
          (decs.length ? '<div><strong>Decisions:</strong> ' + decs.slice(-3).map((x) => esc(x.text || x)).join(' · ') + '</div>' : '') +
          (hist.length ? '<div class="muted"><strong>History:</strong> ' + hist.slice(-3).map((x) => esc(x.content || x)).join(' · ') + '</div>' : '') + '</div>';
      }).join('') : '<span class="muted">No projects synced from ASUS yet.</span>';

      if (selectedTaskId) await selectTask(selectedTaskId);

      const wMap = {};
      for (const x of d.workers) wMap[x.worker_id] = x;
      const allW = [...d.workers];
      for (const rw of (d.registeredWorkers || [])) {
        if (!wMap[rw.worker_id]) allW.push({ worker_id: rw.worker_id, name: rw.name, host: '-', providers_json: '[]', capabilities_json: rw.capabilities_json, last_seen_at: 0, revoked: rw.revoked });
      }
      document.getElementById('workersList').innerHTML = allW.length ? '<table><tr><th>Worker</th><th>Host</th><th>Providers</th><th>Status</th></tr>' +
        allW.map((x) => {
          const online = x.last_seen_at && (now - x.last_seen_at < 60_000);
          const st = x.revoked ? 'revoked' : (online ? 'online' : 'offline');
          const provsList = JSON.parse(x.providers_json || '[]').join(', ') || '-';
          return '<tr><td><strong>' + esc(x.name || x.worker_id) + '</strong> <span class="muted">(' + esc(x.worker_id) + ')</span></td>' +
            '<td>' + esc(x.host || '-') + '</td><td>' + esc(provsList) + '</td><td>' + badge(st) + '</td></tr>';
        }).join('') + '</table>' : '<span class="muted">No workers registered yet.</span>';

      const locksHtml = (d.locks || []).length ? '<table><tr><th>Lock Key</th><th>Owner</th><th>Fence</th><th>Expires</th><th>Action</th></tr>' +
        d.locks.map((l) => '<tr><td><code>' + esc(l.lock_key) + '</code></td><td>' + esc(l.owner_worker_id) + '</td><td>#' + esc(l.fencing_token) + '</td>' +
          '<td>' + esc(Math.max(0, Math.round((l.expires_at - now)/1000)) + 's') + '</td>' +
          '<td><button class="reject" onclick="forceUnlock(\\'' + esc(l.lock_key) + '\\')">Force Release</button></td></tr>').join('') + '</table>' : '<div class="muted">No active locks.</div>';
      const hoHtml = (d.handoffs || []).length ? '<table style="margin-top:8px;"><tr><th>Task</th><th>Ver</th><th>Worker</th><th>Next Step</th></tr>' +
        d.handoffs.slice(0, 8).map((h) => {
          const b = JSON.parse(h.bundle_json || '{}');
          return '<tr><td>' + esc(h.task_id) + '</td><td>v' + esc(h.version) + '</td><td>' + esc(h.worker_id) + '</td><td>' + esc(b.nextStep || b.state || '-') + '</td></tr>';
        }).join('') + '</table>' : '<div class="muted" style="margin-top:6px;">No handoff bundles yet.</div>';
      document.getElementById('locksHandoffs').innerHTML = locksHtml + hoHtml;
    }

    async function registerWorker(e) {
      e.preventDefault();
      const name = document.getElementById('wName').value.trim();
      const res = await api('/api/workers/register', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ name })
      });
      const box = document.getElementById('wTokenBox');
      box.style.display = 'block';
      box.textContent = 'Save these env vars in the new machine .env (token shown once):\\n' +
        'AI_POOL_REMOTE_URL=' + location.origin + '\\n' +
        'AI_POOL_WORKER_ID=' + res.workerId + '\\n' +
        'AI_POOL_WORKER_TOKEN=' + res.token + '\\n' +
        'AI_POOL_ALLOWED_REPOS=C:\\\\path\\\\to\\\\repo';
      document.getElementById('wName').value = '';
      await loadAll();
    }

    async function forceUnlock(lockKey) {
      if (!confirm('Force-release lock ' + lockKey + '?')) return;
      await api('/api/locks/' + encodeURIComponent(lockKey) + '/force-release', { method:'POST' });
      await loadAll();
    }

    let webllmEngine = null;
    (function checkWebGpu() {
      const b = document.getElementById('webgpuBadge');
      if (navigator.gpu) {
        b.className = 'pill ok';
        b.textContent = 'WebGPU Available';
      } else {
        b.className = 'pill bad';
        b.textContent = 'WebGPU Unavailable (fallback active)';
        document.getElementById('webllmLoadBtn').disabled = true;
      }
    })();

    async function initWebLLM() {
      const st = document.getElementById('webllmStatus');
      const modelId = document.getElementById('webllmModel').value;
      if (!navigator.gpu) { st.textContent = 'WebGPU not supported in this browser; using ASUS/cloud workers.'; return; }
      st.textContent = 'Loading MLC WebLLM (' + modelId + ')...';
      try {
        const webllm = await import('https://esm.run/@mlc-ai/web-llm');
        webllmEngine = await webllm.CreateMLCEngine(modelId, {
          initProgressCallback: (p) => { st.textContent = p.text || ('Loading: ' + Math.round((p.progress || 0) * 100) + '%'); },
        });
        st.textContent = 'WebLLM ready: ' + modelId + ' (running locally in browser)';
        document.getElementById('webllmRunBtn').disabled = false;
      } catch (err) {
        st.textContent = 'WebLLM unavailable (' + err.message + '); falling back to ASUS/cloud workers.';
      }
    }

    async function runPromptInWebLLM() {
      if (!webllmEngine) return;
      const prompt = document.getElementById('tPrompt').value.trim();
      if (!prompt) { alert('Enter a prompt in the composer above first.'); return; }
      const modelId = document.getElementById('webllmModel').value;
      const st = document.getElementById('webllmStatus');
      const out = document.getElementById('webllmOut');
      st.textContent = 'Generating locally on WebGPU...';
      const created = await api('/api/tasks', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ kind:'chat', projectName: document.getElementById('tProject').value || null, prompt, providerPref:'webllm', modelPref:modelId }),
      });
      const reply = await webllmEngine.chat.completions.create({ messages: [{ role:'user', content: prompt }], max_tokens: 512 });
      const text = reply.choices?.[0]?.message?.content || '';
      out.style.display = 'block';
      out.textContent = text;
      await api('/api/tasks/' + encodeURIComponent(created.task.id) + '/browser-complete', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({
          workerId: 'browser-webllm',
          model: modelId,
          projectName: document.getElementById('tProject').value || null,
          resultSummary: text.slice(0, 2000),
          handoff: { schema:'ai-pool.handoff.v1', taskId: created.task.id, goal: prompt, state:'done', nextStep:'Complete', routing:{ provider:'webllm', model:modelId } },
        }),
      });
      st.textContent = 'Completed locally via ' + modelId;
      await loadAll();
    }

    async function copyHandoffPrompt(url) {
      const prompt = document.getElementById('tPrompt').value.trim() || '(no prompt entered)';
      try { await navigator.clipboard.writeText(prompt); } catch { /* ignore */ }
      document.getElementById('handoffCopyMsg').textContent = 'Prompt copied. Opening ' + url + ' (sign in with your own account).';
      window.open(url, '_blank', 'noopener,noreferrer');
    }

    loadAll();
    setInterval(loadAll, 3000);
  </script>`;
}
