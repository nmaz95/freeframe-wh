'use strict';

// The page of the FreeFrame panel. No Node here: everything goes through
// window.freeframe.call (see preload.js). Server text is always set with
// textContent, never as HTML.

(function panel() {
  const $ = (id) => document.getElementById(id);
  const call = (channel, args) => window.freeframe.call(channel, args);

  const views = ['view-loading', 'view-login', 'view-projects'];
  function show(view) {
    views.forEach((id) => {
      $(id).hidden = id !== view;
    });
  }

  function setText(el, text) {
    el.textContent = text || '';
    el.hidden = !text;
  }

  // ------------------------------------------------------------- sign-in

  // 'password' | 'code-request' | 'code-verify'
  let loginMode = 'password';

  function setLoginMode(mode) {
    loginMode = mode;
    $('password-row').hidden = mode !== 'password';
    $('code-row').hidden = mode !== 'code-verify';
    $('login-submit').textContent = mode === 'code-request' ? 'Email me a code' : 'Sign in';
    $('login-mode').textContent = mode === 'password' ? 'Sign in with an emailed code' : 'Sign in with a password';
    setText($('login-error'), '');
  }

  function showLogin(state) {
    $('account').hidden = true;
    if (state.account) {
      if (state.account.serverUrl && !$('server').value) $('server').value = state.account.serverUrl;
      if (state.account.email && !$('email').value) $('email').value = state.account.email;
    }
    setLoginMode('password');
    show('view-login');
  }

  async function submitLogin(event) {
    event.preventDefault();
    const serverUrl = $('server').value;
    const email = $('email').value.trim();
    const button = $('login-submit');
    button.disabled = true;
    setText($('login-error'), '');
    try {
      let res;
      if (loginMode === 'password') {
        res = await call('ff:login', { serverUrl, email, password: $('password').value });
      } else if (loginMode === 'code-request') {
        res = await call('ff:send-code', { serverUrl, email });
        if (res.ok) {
          setLoginMode('code-verify');
          $('code').value = '';
          $('code').focus();
          return;
        }
      } else {
        res = await call('ff:verify-code', { serverUrl, email, code: $('code').value.trim() });
      }
      if (!res.ok) {
        setText($('login-error'), res.error.message);
        return;
      }
      $('password').value = '';
      $('code').value = '';
      applyState(res.data);
    } finally {
      button.disabled = false;
    }
  }

  // ------------------------------------------------------------ projects

  const ROLE_LABELS = { owner: 'Owner', editor: 'Editor', reviewer: 'Reviewer', viewer: 'Viewer' };

  function projectRow(project) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'project-name';
    name.textContent = project.name;
    const meta = document.createElement('span');
    meta.className = 'muted';
    const count = project.asset_count === 1 ? '1 asset' : `${project.asset_count || 0} assets`;
    meta.textContent = [count, ROLE_LABELS[project.role]].filter(Boolean).join(' · ');
    li.append(name, meta);
    return li;
  }

  async function loadProjects() {
    const list = $('projects');
    list.replaceChildren();
    setText($('projects-status'), 'Loading projects…');
    const res = await call('ff:projects');
    if (!res.ok) {
      if (res.error.code === 'session_expired') {
        applyState((await call('ff:state')).data || { signedIn: false });
        setText($('notice'), res.error.message);
        return;
      }
      setText($('projects-status'), res.error.message);
      return;
    }
    const projects = res.data || [];
    setText($('projects-status'), projects.length ? '' : 'No projects yet.');
    list.replaceChildren(...projects.map(projectRow));
  }

  // --------------------------------------------------------------- state

  function applyState(state) {
    setText($('notice'), state.notice);
    if (!state.signedIn) {
      showLogin(state);
      return;
    }
    $('account-name').textContent = state.user ? state.user.name || state.user.email : state.account.email || '';
    $('account').hidden = false;
    show('view-projects');
    loadProjects();
  }

  async function refreshResolve() {
    const res = await call('resolve:info');
    const el = $('resolve-status');
    if (!res.ok) {
      el.textContent = `DaVinci Resolve: ${res.error.message}`;
      el.classList.add('error');
      return;
    }
    el.classList.remove('error');
    const info = res.data;
    const parts = [`Resolve ${info.version || ''}`.trim()];
    if (info.project) parts.push(info.project);
    if (info.timeline) {
      parts.push(`${info.timeline.name} (${info.timeline.frameRate} fps, starts ${info.timeline.startTimecode})`);
    } else if (info.project) {
      parts.push('no timeline open');
    }
    el.textContent = parts.join(' · ');
  }

  // ---------------------------------------------------------------- boot

  $('login-form').addEventListener('submit', submitLogin);
  $('login-mode').addEventListener('click', () => {
    setLoginMode(loginMode === 'password' ? 'code-request' : 'password');
  });
  $('logout').addEventListener('click', async () => {
    const res = await call('ff:logout');
    applyState(res.ok ? res.data : { signedIn: false });
  });
  $('reload').addEventListener('click', () => {
    loadProjects();
    refreshResolve();
  });
  window.addEventListener('focus', refreshResolve);

  call('ff:state').then((res) => {
    applyState(res.ok ? res.data : { signedIn: false, notice: res.error.message });
  });
  refreshResolve();
})();
