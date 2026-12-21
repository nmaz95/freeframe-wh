'use strict';

// The page of the FreeFrame panel. No Node here: everything goes through
// window.freeframe.call (see preload.js). Server text is always set with
// textContent, never as HTML.

(function panel() {
  const $ = (id) => document.getElementById(id);
  const rawCall = (channel, args) => window.freeframe.call(channel, args);

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    Object.entries(props).forEach(([key, value]) => {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node[key] = value;
    });
    node.append(...children.filter(Boolean));
    return node;
  }

  const views = ['view-loading', 'view-login', 'view-projects', 'view-assets', 'view-review'];
  function show(view) {
    views.forEach((id) => {
      $(id).hidden = id !== view;
    });
  }

  function setText(node, text) {
    node.textContent = text || '';
    node.hidden = !text;
  }

  /** A call that sends an ended session back to the sign-in form. */
  async function call(channel, args) {
    const res = await rawCall(channel, args);
    if (!res.ok && res.error.code === 'session_expired') {
      const state = await rawCall('ff:state');
      applyState({ ...(state.ok ? state.data : {}), signedIn: false, notice: res.error.message });
    }
    return res;
  }

  // What is open: {project: {id, name}, asset: {id, name}, versionId}.
  const nav = { project: null, asset: null, versionId: null };
  // The open asset's ready versions, as the API lists them.
  let versions = [];
  // The version whose markers are on the open timeline, when the panel put
  // them there: after a change to its comments the markers follow by themselves.
  let syncedVersionId = null;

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
        res = await rawCall('ff:login', { serverUrl, email, password: $('password').value });
      } else if (loginMode === 'code-request') {
        res = await rawCall('ff:send-code', { serverUrl, email });
        if (res.ok) {
          setLoginMode('code-verify');
          $('code').value = '';
          $('code').focus();
          return;
        }
      } else {
        res = await rawCall('ff:verify-code', { serverUrl, email, code: $('code').value.trim() });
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

  function rowButton(title, meta, onclick) {
    return el('li', {}, [
      el('button', { type: 'button', class: 'row', onclick }, [
        el('span', { class: 'row-title', text: title }),
        el('span', { class: 'muted', text: meta }),
      ]),
    ]);
  }

  async function openProjects() {
    nav.project = null;
    nav.asset = null;
    show('view-projects');
    $('projects').replaceChildren();
    setText($('projects-status'), 'Loading projects…');
    const res = await call('ff:projects');
    if (!res.ok) {
      setText($('projects-status'), res.error.message);
      return;
    }
    const projects = res.data || [];
    setText($('projects-status'), projects.length ? '' : 'No projects yet.');
    $('projects').replaceChildren(...projects.map((p) => {
      const count = p.asset_count === 1 ? '1 asset' : `${p.asset_count || 0} assets`;
      const meta = [count, ROLE_LABELS[p.role]].filter(Boolean).join(' · ');
      return rowButton(p.name, meta, () => openAssets({ id: p.id, name: p.name }));
    }));
  }

  // -------------------------------------------------------------- assets

  let assets = [];

  function renderAssets() {
    const needle = $('assets-filter').value.trim().toLowerCase();
    const shown = assets.filter((a) => a.name.toLowerCase().includes(needle));
    let empty = '';
    if (!assets.length) empty = 'No video or audio in this project yet.';
    else if (!shown.length) empty = 'Nothing matches that name.';
    setText($('assets-status'), empty);
    $('assets').replaceChildren(...shown.map((a) => {
      const version = a.latest_version ? `v${a.latest_version.version_number}` : 'no version';
      const count = a.comment_count === 1 ? '1 comment' : `${a.comment_count || 0} comments`;
      return rowButton(a.name, `${version} · ${count}`, () => openReview({ id: a.id, name: a.name }, null));
    }));
  }

  async function openAssets(project) {
    nav.project = project;
    nav.asset = null;
    show('view-assets');
    $('assets-title').textContent = project.name;
    $('assets-filter').value = '';
    assets = [];
    $('assets').replaceChildren();
    setText($('assets-status'), 'Loading…');
    const res = await call('ff:assets', { projectId: project.id });
    if (!res.ok) {
      setText($('assets-status'), res.error.message);
      return;
    }
    assets = res.data || [];
    renderAssets();
  }

  // -------------------------------------------------------------- review

  function status(text, isError = false) {
    const node = $('review-status');
    setText(node, text);
    node.classList.toggle('error', isError);
  }

  /** "2 added, 1 removed" and so on, for what a sync did. */
  function syncSummary(r) {
    const parts = [];
    if (r.added) parts.push(`${r.added} added`);
    if (r.removed) parts.push(`${r.removed} removed`);
    if (r.kept) parts.push(`${r.kept} unchanged`);
    if (r.skipped) parts.push(`${r.skipped} outside the timeline`);
    if (r.failed) parts.push(`${r.failed} refused by Resolve`);
    let placed = '';
    if (r.placement.sourceTimecode && r.placement.offset > 0) {
      placed = ` Placed from ${r.placement.sourceTimecode}, where the file starts.`;
    } else if (r.placement.note) {
      placed = ` Placed from the start of the timeline: ${r.placement.note}.`;
    }
    return `Markers on “${r.timeline.name}”: ${parts.length ? parts.join(', ') : 'no timed comments'}.${placed}`;
  }

  async function syncMarkers({ quiet = false } = {}) {
    if (!nav.asset || !nav.versionId) return;
    if (!quiet) status('Syncing markers…');
    const res = await call('resolve:sync', {
      link: {
        projectId: nav.project.id,
        projectName: nav.project.name,
        assetId: nav.asset.id,
        assetName: nav.asset.name,
        versionId: nav.versionId,
      },
    });
    if (!res.ok) {
      status(res.error.message, true);
      return;
    }
    syncedVersionId = nav.versionId;
    status(syncSummary(res.data), res.data.failed > 0);
  }

  async function removeMarkers() {
    status('Removing markers…');
    const res = await call('resolve:remove');
    if (!res.ok) {
      status(res.error.message, true);
      return;
    }
    syncedVersionId = null;
    const n = res.data.removed;
    status(n ? `Removed ${n} FreeFrame marker${n === 1 ? '' : 's'}. Your own markers are untouched.` : 'No FreeFrame markers on this timeline.');
  }

  function authorName(comment) {
    if (comment.author && comment.author.name) return comment.author.name;
    if (comment.guest_author && comment.guest_author.name) return comment.guest_author.name;
    return 'Guest';
  }

  function clockLabel(seconds) {
    const s = Math.floor(seconds);
    const pad = (v) => String(v).padStart(2, '0');
    return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
  }

  /** After a comment changed: show it, and keep synced markers in step. */
  async function afterChange() {
    await loadComments();
    if (syncedVersionId && syncedVersionId === nav.versionId) await syncMarkers({ quiet: true });
  }

  function replyForm(comment, host) {
    const input = el('textarea', { rows: 2, placeholder: 'Reply', required: true });
    input.setAttribute('aria-label', `Reply to ${authorName(comment)}`);
    const send = el('button', { type: 'submit', text: 'Reply' });
    const form = el('form', { class: 'reply-form' }, [
      input,
      el('div', { class: 'composer-row' }, [
        el('button', { type: 'button', class: 'link', text: 'Cancel', onclick: () => form.remove() }),
        send,
      ]),
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      send.disabled = true;
      const res = await call('ff:reply', {
        assetId: nav.asset.id, versionId: nav.versionId, commentId: comment.id, body: input.value.trim(),
      });
      send.disabled = false;
      if (!res.ok) {
        status(res.error.message, true);
        return;
      }
      await afterChange();
    });
    host.append(form);
    input.focus();
  }

  function replyNodes(replies) {
    return (replies || []).flatMap((reply) => [
      el('div', { class: 'reply' }, [
        el('span', { class: 'comment-author', text: authorName(reply) }),
        el('p', { class: 'comment-body', text: reply.body }),
      ]),
      ...replyNodes(reply.replies),
    ]);
  }

  function commentNode(comment) {
    const timed = typeof comment.timecode_start === 'number';
    const head = el('div', { class: 'comment-head' }, [
      timed
        ? el('button', {
          type: 'button',
          class: 'timecode',
          text: comment.timeline_timecode || clockLabel(comment.timecode_start),
          title: 'Move the playhead here',
          onclick: async () => {
            const res = await call('resolve:goto', {
              assetId: nav.asset.id, versionId: nav.versionId, seconds: comment.timecode_start,
            });
            if (!res.ok) status(res.error.message, true);
          },
        })
        : null,
      el('span', { class: 'comment-author', text: authorName(comment) }),
      comment.resolved ? el('span', { class: 'badge', text: 'Resolved' }) : null,
    ]);
    const li = el('li', { class: comment.resolved ? 'comment resolved' : 'comment' });
    const actions = el('div', { class: 'comment-actions' }, [
      el('button', {
        type: 'button',
        class: 'link',
        text: 'Reply',
        onclick: () => {
          if (!li.querySelector('.reply-form')) replyForm(comment, li);
        },
      }),
      el('button', {
        type: 'button',
        class: 'link',
        text: comment.resolved ? 'Reopen' : 'Resolve',
        onclick: async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          const res = await call('ff:resolve', {
            assetId: nav.asset.id, versionId: nav.versionId, commentId: comment.id, resolved: !comment.resolved,
          });
          if (!res.ok) {
            button.disabled = false;
            status(res.error.message, true);
            return;
          }
          await afterChange();
        },
      }),
    ]);
    li.append(head, el('p', { class: 'comment-body', text: comment.body }), ...replyNodes(comment.replies), actions);
    return li;
  }

  async function loadComments() {
    const { asset, versionId } = nav;
    const res = await call('ff:comments', { assetId: asset.id, versionId });
    // The user moved on while this was loading.
    if (nav.asset !== asset || nav.versionId !== versionId) return;
    if (!res.ok) {
      $('comments').replaceChildren();
      status(res.error.message, true);
      return;
    }
    const comments = (res.data || []).slice().sort((a, b) => {
      // Timed comments in cut order, then the general ones.
      const at = typeof a.timecode_start === 'number' ? a.timecode_start : Infinity;
      const bt = typeof b.timecode_start === 'number' ? b.timecode_start : Infinity;
      return at - bt || String(a.created_at).localeCompare(String(b.created_at));
    });
    $('comments').replaceChildren(
      ...(comments.length
        ? comments.map(commentNode)
        : [el('li', { class: 'muted', text: 'No comments on this version yet.' })]),
    );
  }

  /**
   * Open an asset's comments. `versionId` picks the version (a remembered
   * link); without it the one a share link or the player opens with.
   */
  async function openReview(asset, versionId, { synced = false } = {}) {
    nav.asset = asset;
    nav.versionId = null;
    syncedVersionId = null;
    show('view-review');
    $('review-back').textContent = `‹ ${nav.project ? nav.project.name : 'Projects'}`;
    $('review-name').textContent = asset.name;
    $('review-version').replaceChildren();
    $('comments').replaceChildren();
    status('Loading…');

    const res = await call('ff:versions', { assetId: asset.id });
    if (nav.asset !== asset) return;
    if (!res.ok) {
      // An asset stacked onto another, or deleted, since it was linked.
      status(`${res.error.message}. Go back and choose the asset again.`, true);
      return;
    }
    versions = (res.data || []).filter((v) => v.processing_status === 'ready');
    if (!versions.length) {
      status('This asset has no version ready yet.', true);
      return;
    }
    $('review-version').replaceChildren(...versions.map((v) =>
      el('option', { value: v.id, text: `v${v.version_number}${v.is_current ? ' (current)' : ''}` })));
    const chosen = versions.find((v) => v.id === versionId) || versions.find((v) => v.is_current) || versions[0];
    $('review-version').value = chosen.id;
    nav.versionId = chosen.id;
    if (synced && chosen.id === versionId) syncedVersionId = chosen.id;
    status('');
    await loadComments();
  }

  function versionDuration() {
    const version = versions.find((v) => v.id === nav.versionId);
    const file = version && version.files && version.files[0];
    return file && typeof file.duration_seconds === 'number' ? file.duration_seconds : null;
  }

  async function submitComment(event) {
    event.preventDefault();
    const body = $('composer-body').value.trim();
    if (!body || !nav.versionId) return;
    $('composer-send').disabled = true;
    const res = await call('ff:comment', {
      assetId: nav.asset.id,
      versionId: nav.versionId,
      body,
      atPlayhead: $('composer-playhead').checked,
      durationSeconds: versionDuration(),
    });
    $('composer-send').disabled = false;
    if (!res.ok) {
      status(res.error.message, true);
      return;
    }
    $('composer-body').value = '';
    await afterChange();
  }

  // --------------------------------------------------------------- state

  function describeResolve(info) {
    const parts = [`Resolve ${info.version || ''}`.trim()];
    if (info.project) parts.push(info.project);
    if (info.timeline) {
      const fps = Math.round(info.timeline.fps * 1000) / 1000;
      parts.push(`${info.timeline.name} (${fps} fps, starts ${info.timeline.startTimecode})`);
    } else if (info.project) {
      parts.push('no timeline open');
    }
    return parts.join(' · ');
  }

  async function refreshResolve() {
    const res = await rawCall('resolve:info');
    const node = $('resolve-status');
    node.classList.toggle('error', !res.ok);
    node.textContent = res.ok ? describeResolve(res.data) : `DaVinci Resolve: ${res.error.message}`;
    return res.ok ? res.data : null;
  }

  async function applyState(state) {
    setText($('notice'), state.notice);
    if (!state.signedIn) {
      showLogin(state);
      return;
    }
    $('account-name').textContent = state.user ? state.user.name || state.user.email : state.account.email || '';
    $('account').hidden = false;
    // A timeline that was synced before reopens on its asset and version.
    const info = await refreshResolve();
    const link = info && info.link;
    if (link) {
      nav.project = { id: link.projectId, name: link.projectName };
      openReview({ id: link.assetId, name: link.assetName }, link.versionId, { synced: true });
    } else {
      openProjects();
    }
  }

  // ---------------------------------------------------------------- boot

  $('login-form').addEventListener('submit', submitLogin);
  $('login-mode').addEventListener('click', () => {
    setLoginMode(loginMode === 'password' ? 'code-request' : 'password');
  });
  $('logout').addEventListener('click', async () => {
    const res = await rawCall('ff:logout');
    applyState(res.ok ? res.data : { signedIn: false });
  });
  $('projects-reload').addEventListener('click', openProjects);
  $('assets-back').addEventListener('click', openProjects);
  $('assets-reload').addEventListener('click', () => openAssets(nav.project));
  $('assets-filter').addEventListener('input', renderAssets);
  $('review-back').addEventListener('click', () => (nav.project ? openAssets(nav.project) : openProjects()));
  $('review-reload').addEventListener('click', afterChange);
  $('review-version').addEventListener('change', async (event) => {
    nav.versionId = event.target.value;
    status(syncedVersionId ? 'Markers on the timeline are from another version. Sync to replace them.' : '');
    await loadComments();
  });
  $('sync').addEventListener('click', () => syncMarkers());
  $('remove').addEventListener('click', removeMarkers);
  $('composer').addEventListener('submit', submitComment);
  window.addEventListener('focus', refreshResolve);

  rawCall('ff:state').then((res) => {
    applyState(res.ok ? res.data : { signedIn: false, notice: res.error.message });
  });
})();
