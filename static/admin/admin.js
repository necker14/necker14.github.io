/* 博客管理后台：直接调用 GitHub API 读写 content/posts/*.md，图片上传到自建图床 */
(function () {
    'use strict';

    const OWNER = 'necker14';
    const REPO = 'necker14.github.io';
    const BRANCH = 'main';
    const POSTS_DIR = 'content/posts';
    const SITE = 'https://necker14.github.io';
    const IMGBED = 'https://cloudflare-imgbed-dxo.pages.dev';
    const IMGBED_FOLDER = 'blog';

    const GH_TOKEN_KEY = 'blogadmin_gh_token';
    const IMG_TOKEN_KEY = 'blogadmin_imgbed_token';

    const $ = (id) => document.getElementById(id);
    const state = {
        ghToken: localStorage.getItem(GH_TOKEN_KEY) || '',
        posts: [],
        current: null, // 正在编辑的文章
    };

    // ---------------------------------------------------------------
    // 工具函数
    // ---------------------------------------------------------------
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }

    function b64encode(str) {
        const bytes = new TextEncoder().encode(str);
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return btoa(bin);
    }

    function b64decode(b64) {
        const bin = atob(String(b64 || '').replace(/\s/g, ''));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new TextDecoder().decode(bytes);
    }

    function todayStr() {
        const d = new Date();
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }

    let toastTimer = null;
    function toast(msg) {
        const t = $('toast');
        t.textContent = msg;
        t.hidden = false;
        requestAnimationFrame(() => t.classList.add('show'));
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            t.classList.remove('show');
            setTimeout(() => { t.hidden = true; }, 220);
        }, 2600);
    }

    async function mapLimit(items, limit, fn) {
        const results = new Array(items.length);
        let idx = 0;
        async function worker() {
            while (idx < items.length) {
                const i = idx++;
                results[i] = await fn(items[i], i);
            }
        }
        await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
        return results;
    }

    function friendlyError(e) {
        const msg = (e && e.message) ? e.message : String(e);
        if (e && e.status === 401) return 'GitHub Token 无效或已过期，请退出后重新填写 Token';
        if (e && e.status === 403) return '没有权限或被限流：请确认 Token 的 Contents 权限为 Read and write（' + msg + '）';
        if (e && e.status === 409) return '文件冲突，请刷新列表后重试';
        if (e && e.status === 422) return '请求被拒绝（可能是同名文件已存在，或 Token 无写入权限）';
        return msg;
    }

    // ---------------------------------------------------------------
    // GitHub API
    // ---------------------------------------------------------------
    async function gh(path, opts = {}) {
        const { method = 'GET', body, token = state.ghToken } = opts;
        const res = await fetch('https://api.github.com' + path, {
            method,
            headers: {
                'Authorization': 'Bearer ' + token,
                'Accept': 'application/vnd.github+json',
                'X-GitHub-Api-Version': '2022-11-28',
                ...(body ? { 'Content-Type': 'application/json' } : {})
            },
            body: body ? JSON.stringify(body) : undefined
        });
        if (res.status === 204) return null;
        const text = await res.text();
        let data = null;
        try { data = JSON.parse(text); } catch (e) { /* ignore */ }
        if (!res.ok) {
            const err = new Error((data && data.message) || text || res.statusText);
            err.status = res.status;
            throw err;
        }
        return data;
    }

    // ---------------------------------------------------------------
    // front matter 解析 / 序列化
    // ---------------------------------------------------------------
    function unquote(v) {
        v = String(v == null ? '' : v).trim();
        if (!v) return '';
        if (v.startsWith('"')) {
            try { return JSON.parse(v); } catch (e) { return v.slice(1, -1); }
        }
        if (v.startsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
        return v;
    }

    function splitFrontMatter(raw) {
        const text = String(raw || '').replace(/\r\n/g, '\n');
        const m = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
        if (!m) return { fm: '', body: text };
        return { fm: m[1], body: text.slice(m[0].length).replace(/^\n+/, '') };
    }

    function parsePost(raw, fileName) {
        const { fm, body } = splitFrontMatter(raw);
        const res = {
            title: '', slug: '', date: '', tags: [], draft: false,
            cover: { image: '', alt: '' }, extra: [],
            body: body, fileName: fileName || ''
        };
        const lines = fm.split('\n');
        let i = 0;
        while (i < lines.length) {
            const line = lines[i];
            if (!line.trim()) { i++; continue; }
            const m = line.match(/^([A-Za-z_][\w-]*):(?:\s*(.*))?$/);
            if (!m) { res.extra.push(line); i++; continue; }
            const key = m[1];
            const rest = (m[2] || '').trim();
            if (key === 'tags') {
                if (rest.startsWith('[')) {
                    try { res.tags = JSON.parse(rest); }
                    catch (e) { res.tags = rest.slice(1, -1).split(',').map(unquote).filter(Boolean); }
                    i++;
                } else {
                    const tags = [];
                    if (rest) tags.push(unquote(rest));
                    i++;
                    while (i < lines.length && /^\s*-\s+/.test(lines[i])) {
                        tags.push(unquote(lines[i].replace(/^\s*-\s+/, '')));
                        i++;
                    }
                    res.tags = tags;
                }
                continue;
            }
            if (key === 'cover') {
                i++;
                while (i < lines.length && /^\s+/.test(lines[i])) {
                    const cm = lines[i].trim().match(/^([\w-]+):(?:\s*(.*))?$/);
                    if (cm) res.cover[cm[1]] = unquote(cm[2] || '');
                    i++;
                }
                continue;
            }
            if (key === 'title' || key === 'slug' || key === 'date') {
                res[key] = unquote(rest);
                i++;
                continue;
            }
            if (key === 'draft') {
                res.draft = /^(true|yes|1)$/i.test(rest);
                i++;
                continue;
            }
            // 未知字段原样保留（如 about 的 hiddenInHomeList / showToc 等）
            res.extra.push(line);
            i++;
            while (i < lines.length && /^\s+/.test(lines[i])) {
                res.extra.push(lines[i]);
                i++;
            }
        }
        res.date = (res.date || '').slice(0, 10);
        return res;
    }

    function serializePost(p) {
        const L = ['---'];
        L.push('title: ' + JSON.stringify(p.title));
        L.push('slug: ' + JSON.stringify(p.slug));
        L.push('date: ' + p.date);
        const tags = (p.tags || []).map((t) => String(t).trim()).filter(Boolean);
        L.push('tags: [' + tags.map((t) => JSON.stringify(t)).join(', ') + ']');
        L.push('draft: ' + (p.draft ? 'true' : 'false'));
        if (p.cover && p.cover.image) {
            L.push('cover:');
            L.push('  image: ' + JSON.stringify(p.cover.image));
            L.push('  alt: ' + JSON.stringify(p.cover.alt || p.title));
            L.push('  relative: false');
            L.push('  hiddenInList: false');
            L.push('  hiddenInSingle: false');
        }
        (p.extra || []).forEach((l) => L.push(l));
        L.push('---');
        return L.join('\n') + '\n\n' + String(p.body || '').replace(/^\n+/, '');
    }

    // ---------------------------------------------------------------
    // 视图切换
    // ---------------------------------------------------------------
    function showView(name) {
        $('gate').hidden = name !== 'gate';
        $('listView').hidden = name !== 'list';
        $('editorView').hidden = name !== 'editor';
        const logged = !!state.ghToken && name !== 'gate';
        $('btnSettings').hidden = !logged;
        $('btnLogout').hidden = !logged;
        window.scrollTo(0, 0);
    }

    // ---------------------------------------------------------------
    // 登录 / 初始化
    // ---------------------------------------------------------------
    async function connectWithToken(token) {
        const errEl = $('gateError');
        errEl.hidden = true;
        const btn = $('btnConnect');
        btn.disabled = true;
        btn.textContent = '连接中…';
        try {
            const user = await gh('/user', { token });
            if (!user || !user.login) throw new Error('Token 无效');
            state.ghToken = token;
            localStorage.setItem(GH_TOKEN_KEY, token);
            await startApp();
        } catch (e) {
            errEl.textContent = '连接失败：' + friendlyError(e);
            errEl.hidden = false;
        } finally {
            btn.disabled = false;
            btn.textContent = '连接';
        }
    }

    async function startApp() {
        showView('list');
        await loadPosts();
    }

    // ---------------------------------------------------------------
    // 文章列表
    // ---------------------------------------------------------------
    async function loadPosts() {
        const sub = $('listSub');
        const list = $('postList');
        sub.textContent = '正在加载文章…';
        try {
            // 加时间戳绕过 GitHub API 的短时缓存，保证刚保存/删除后刷新能看到最新列表
            const bust = `&_=${Date.now()}`;
            const entries = await gh(`/repos/${OWNER}/${REPO}/contents/${POSTS_DIR}?ref=${BRANCH}${bust}`);
            const files = (Array.isArray(entries) ? entries : []).filter(
                (e) => e.type === 'file' && e.name.endsWith('.md') && e.name !== '_index.md'
            );
            const posts = await mapLimit(files, 6, async (f) => {
                try {
                    const c = await gh(`/repos/${OWNER}/${REPO}/contents/${POSTS_DIR}/${encodeURIComponent(f.name)}?ref=${BRANCH}${bust}`);
                    const p = parsePost(b64decode(c.content), f.name);
                    p.sha = c.sha;
                    return p;
                } catch (e) {
                    if (e && e.status === 404) return null; // 列表缓存里残留的已删除文件，跳过
                    throw e;
                }
            });
            const valid = posts.filter(Boolean);
            valid.sort((a, b) => String(b.date).localeCompare(String(a.date)));
            state.posts = valid;
            renderList();
        } catch (e) {
            if (e && e.status === 401) {
                localStorage.removeItem(GH_TOKEN_KEY);
                state.ghToken = '';
                $('gateError').textContent = '登录已过期，请重新填写 GitHub Token。';
                $('gateError').hidden = false;
                showView('gate');
                return;
            }
            sub.textContent = '加载失败：' + friendlyError(e);
            list.innerHTML = '';
        }
    }

    function renderList() {
        const posts = state.posts;
        $('listSub').textContent = `共 ${posts.length} 篇文章 · 仓库 ${OWNER}/${REPO}（${BRANCH} 分支）`;
        const list = $('postList');
        if (!posts.length) {
            list.innerHTML = '<div class="list-empty">还没有文章，点右上角「新建文章」开始写吧。</div>';
            return;
        }
        list.innerHTML = posts.map((p) => {
            const tags = (p.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('');
            const viewUrl = `${SITE}/post/${encodeURIComponent(p.slug || p.fileName.replace(/\.md$/, ''))}/`;
            return `
            <div class="post-item" data-name="${esc(p.fileName)}">
                <div class="post-main">
                    <div class="post-title-row">
                        <span class="post-title">${esc(p.title || p.fileName)}</span>
                        ${p.draft ? '<span class="badge">草稿</span>' : ''}
                    </div>
                    <div class="post-meta">
                        <span>${esc(p.date || '无日期')}</span>
                        <span>${esc(p.fileName)}</span>
                        ${tags}
                    </div>
                </div>
                <div class="post-actions">
                    <button class="btn" data-act="edit">编辑</button>
                    <a class="btn btn-ghost" href="${viewUrl}" target="_blank" rel="noopener">查看</a>
                    <button class="btn btn-danger-ghost" data-act="del">删除</button>
                </div>
            </div>`;
        }).join('');
    }

    function findPost(fileName) {
        return state.posts.find((p) => p.fileName === fileName);
    }

    // ---------------------------------------------------------------
    // 编辑器
    // ---------------------------------------------------------------
    let editingRaw = ''; // 当前编辑的原始内容（用于取 sha 等）

    function openEditor(post, isNew) {
        state.current = post;
        $('editorModeLabel').textContent = isNew ? '新建文章' : ('编辑文章 · ' + post.fileName);
        $('fTitle').value = post.title || '';
        $('fSlug').value = post.slug || '';
        $('fDate').value = post.date || todayStr();
        $('fTags').value = (post.tags || []).join(', ');
        $('fDraft').checked = !!post.draft;
        $('fCover').value = (post.cover && post.cover.image) || '';
        $('fCoverAlt').value = (post.cover && post.cover.alt) || '';
        $('fBody').value = post.body || '';
        updateCoverPreview();
        setPreview(false);
        setSaveStatus('');
        showView('editor');
    }

    function newPost() {
        openEditor({
            title: '', slug: '', date: todayStr(), tags: [], draft: false,
            cover: { image: '', alt: '' }, extra: [], body: '',
            fileName: '', sha: null, isNew: true
        }, true);
    }

    function editPost(fileName) {
        const p = findPost(fileName);
        if (!p) { toast('找不到这篇文章，已刷新列表'); loadPosts(); return; }
        openEditor({ ...p, isNew: false }, false);
    }

    function readForm() {
        const tags = $('fTags').value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
        return {
            title: $('fTitle').value.trim(),
            slug: $('fSlug').value.trim(),
            date: $('fDate').value,
            tags,
            draft: $('fDraft').checked,
            cover: { image: $('fCover').value.trim(), alt: $('fCoverAlt').value.trim() },
            body: $('fBody').value,
            extra: (state.current && state.current.extra) || [],
            fileName: (state.current && state.current.fileName) || '',
            sha: (state.current && state.current.sha) || null,
            isNew: !!(state.current && state.current.isNew),
        };
    }

    function validatePost(p) {
        if (!p.title) return '请填写标题';
        if (!p.slug) return '请填写链接名 slug';
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.slug)) return 'slug 只能用小写字母、数字和连字符（-），例如 wo-de-wen-zhang';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date)) return '请选择日期';
        if (p.isNew && state.posts.some((x) => x.fileName === p.slug + '.md')) return '已存在同名文件 ' + p.slug + '.md，请换一个 slug';
        return '';
    }

    function setSaveStatus(text, cls) {
        const el = $('saveStatus');
        el.textContent = text || '';
        el.className = 'save-status' + (cls ? ' ' + cls : '');
    }

    async function saveCurrent() {
        const p = readForm();
        const err = validatePost(p);
        if (err) { setSaveStatus(err, 'err'); return; }
        const btn = $('btnSave');
        btn.disabled = true;
        setSaveStatus('正在提交到 GitHub…');
        try {
            const content = serializePost(p);
            const fileName = p.fileName || (p.slug + '.md');
            const path = `/repos/${OWNER}/${REPO}/contents/${POSTS_DIR}/${encodeURIComponent(fileName)}`;
            const body = {
                message: `${p.isNew ? '后台新建文章' : '后台更新文章'}：${p.title}`,
                content: b64encode(content),
                branch: BRANCH
            };
            if (p.sha) body.sha = p.sha;
            const resp = await gh(path, { method: 'PUT', body });
            // 直接更新本地列表（GitHub 列表接口有几十秒缓存，不立刻重拉）
            const saved = { ...p, fileName, sha: resp.content.sha, isNew: false };
            state.current = saved;
            state.posts = state.posts.filter((x) => x.fileName !== fileName);
            state.posts.push(saved);
            state.posts.sort((a, b) => String(b.date).localeCompare(String(a.date)));
            renderList();
            $('editorModeLabel').textContent = '编辑文章 · ' + fileName;
            setSaveStatus('✓ 已保存到仓库，约 1 分钟后自动部署上线。部署进度看 GitHub Actions 页面。', 'ok');
            toast('保存成功，等待自动部署');
        } catch (e) {
            setSaveStatus('保存失败：' + friendlyError(e), 'err');
        } finally {
            btn.disabled = false;
        }
    }

    async function deletePost(fileName) {
        const p = findPost(fileName);
        if (!p) return;
        if (!window.confirm(`确定删除《${p.title || fileName}》吗？\n删除后会提交到仓库并自动重新部署，操作不可撤销。`)) return;
        try {
            await gh(`/repos/${OWNER}/${REPO}/contents/${POSTS_DIR}/${encodeURIComponent(fileName)}`, {
                method: 'DELETE',
                body: { message: `后台删除文章：${p.title || fileName}`, sha: p.sha, branch: BRANCH }
            });
            state.posts = state.posts.filter((x) => x.fileName !== fileName);
            renderList();
            toast('已删除，稍后自动部署生效');
        } catch (e) {
            toast('删除失败：' + friendlyError(e));
        }
    }

    // ---------------------------------------------------------------
    // 预览 / 封面预览
    // ---------------------------------------------------------------
    function setPreview(on) {
        const ta = $('fBody');
        const pane = $('previewPane');
        const btn = $('btnPreview');
        if (on) {
            pane.innerHTML = window.marked ? window.marked.parse(ta.value || '') : esc(ta.value);
            pane.hidden = false;
            ta.hidden = true;
            btn.textContent = '继续编辑';
        } else {
            pane.hidden = true;
            ta.hidden = false;
            btn.textContent = '预览';
        }
    }

    function updateCoverPreview() {
        const url = $('fCover').value.trim();
        const wrap = $('coverPreview');
        const img = wrap.querySelector('img');
        if (!url) { wrap.hidden = true; img.removeAttribute('src'); return; }
        img.onload = () => { wrap.hidden = false; };
        img.onerror = () => { wrap.hidden = true; };
        img.src = url;
    }

    // ---------------------------------------------------------------
    // 图片上传到自建图床
    // ---------------------------------------------------------------
    async function uploadImage(file) {
        const token = localStorage.getItem(IMG_TOKEN_KEY);
        if (!token) {
            openSettings();
            throw new Error('还没有填写图床 API Token，请先在「设置」里填好');
        }
        const fd = new FormData();
        fd.append('file', file, file.name);
        const res = await fetch(`${IMGBED}/upload?uploadFolder=${encodeURIComponent(IMGBED_FOLDER)}`, {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + token },
            body: fd
        });
        if (!res.ok) throw new Error('图床上传失败（HTTP ' + res.status + '）');
        let data = null;
        try { data = await res.json(); } catch (e) { /* ignore */ }
        const item = Array.isArray(data) ? data[0] : data;
        if (!item || !item.src) throw new Error('图床返回异常：' + JSON.stringify(data).slice(0, 120));
        return item.src.startsWith('http') ? item.src : IMGBED + item.src;
    }

    function insertAtCursor(text) {
        const ta = $('fBody');
        const before = ta.value.slice(0, ta.selectionStart);
        const after = ta.value.slice(ta.selectionEnd);
        let prefix = '';
        if (before && !before.endsWith('\n')) prefix = '\n\n';
        else if (before && !before.endsWith('\n\n')) prefix = '\n';
        const inserted = prefix + text + '\n';
        ta.value = before + inserted + after;
        const pos = (before + inserted).length;
        ta.selectionStart = ta.selectionEnd = pos;
        ta.focus();
    }

    async function handleBodyUpload(fileList) {
        const files = Array.from(fileList || []);
        if (!files.length) return;
        const btn = $('btnUploadBody');
        btn.disabled = true;
        let ok = 0;
        try {
            for (let i = 0; i < files.length; i++) {
                btn.textContent = `上传中 ${i + 1}/${files.length}…`;
                const url = await uploadImage(files[i]);
                const alt = files[i].name.replace(/\.[^.]+$/, '');
                insertAtCursor(`![${alt}](${url})`);
                ok++;
            }
            toast(`已上传 ${ok} 张图片并插入正文`);
        } catch (e) {
            toast(e.message || '上传失败');
        } finally {
            btn.disabled = false;
            btn.textContent = '上传图片';
            $('bodyFiles').value = '';
        }
    }

    async function handleCoverUpload(file) {
        if (!file) return;
        const btn = $('btnUploadCover');
        btn.disabled = true;
        btn.textContent = '上传中…';
        try {
            const url = await uploadImage(file);
            $('fCover').value = url;
            if (!$('fCoverAlt').value.trim()) $('fCoverAlt').value = file.name.replace(/\.[^.]+$/, '');
            updateCoverPreview();
            toast('封面已上传');
        } catch (e) {
            toast(e.message || '上传失败');
        } finally {
            btn.disabled = false;
            btn.textContent = '上传封面';
            $('coverFile').value = '';
        }
    }

    // ---------------------------------------------------------------
    // 设置弹窗
    // ---------------------------------------------------------------
    function openSettings() {
        $('fImgToken').value = localStorage.getItem(IMG_TOKEN_KEY) || '';
        $('settingsModal').hidden = false;
    }

    function closeSettings() {
        $('settingsModal').hidden = true;
    }

    // ---------------------------------------------------------------
    // 事件绑定
    // ---------------------------------------------------------------
    function bindEvents() {
        // 登录
        $('btnConnect').addEventListener('click', () => {
            const token = $('gateToken').value.trim();
            if (!token) {
                $('gateError').textContent = '请先粘贴 GitHub Token';
                $('gateError').hidden = false;
                return;
            }
            connectWithToken(token);
        });
        $('gateToken').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') $('btnConnect').click();
        });

        // 顶栏
        $('btnSettings').addEventListener('click', openSettings);
        $('btnLogout').addEventListener('click', () => {
            localStorage.removeItem(GH_TOKEN_KEY);
            state.ghToken = '';
            $('gateToken').value = '';
            showView('gate');
        });

        // 列表
        $('btnNew').addEventListener('click', newPost);
        $('btnRefresh').addEventListener('click', loadPosts);
        $('postList').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-act]');
            if (!btn) return;
            const item = btn.closest('.post-item');
            const name = item && item.dataset.name;
            if (!name) return;
            const act = btn.dataset.act;
            if (act === 'edit') editPost(name);
            else if (act === 'del') deletePost(name);
        });

        // 编辑器
        $('btnBack').addEventListener('click', () => { showView('list'); });
        $('btnCancel').addEventListener('click', () => { showView('list'); });
        $('btnSave').addEventListener('click', saveCurrent);
        $('btnPreview').addEventListener('click', () => {
            setPreview($('previewPane').hidden);
        });
        $('btnUploadBody').addEventListener('click', () => $('bodyFiles').click());
        $('bodyFiles').addEventListener('change', (e) => handleBodyUpload(e.target.files));
        $('btnUploadCover').addEventListener('click', () => $('coverFile').click());
        $('coverFile').addEventListener('change', (e) => handleCoverUpload(e.target.files[0]));
        $('btnClearCover').addEventListener('click', () => {
            $('fCover').value = '';
            updateCoverPreview();
        });
        $('fCover').addEventListener('change', updateCoverPreview);

        // 正文 Tab 键插入两个空格
        $('fBody').addEventListener('keydown', (e) => {
            if (e.key === 'Tab') {
                e.preventDefault();
                const ta = e.target;
                const s = ta.selectionStart, en = ta.selectionEnd;
                ta.value = ta.value.slice(0, s) + '  ' + ta.value.slice(en);
                ta.selectionStart = ta.selectionEnd = s + 2;
            }
        });

        // 设置弹窗
        $('btnCloseSettings').addEventListener('click', closeSettings);
        $('btnSaveSettings').addEventListener('click', () => {
            const v = $('fImgToken').value.trim();
            if (v) localStorage.setItem(IMG_TOKEN_KEY, v);
            else localStorage.removeItem(IMG_TOKEN_KEY);
            closeSettings();
            toast('设置已保存');
        });
        $('settingsModal').addEventListener('click', (e) => {
            if (e.target === $('settingsModal')) closeSettings();
        });
    }

    // ---------------------------------------------------------------
    // 启动
    // ---------------------------------------------------------------
    async function init() {
        bindEvents();
        if (!state.ghToken) {
            showView('gate');
            return;
        }
        // 校验已保存的 Token 是否还有效
        $('listView').hidden = false;
        $('listSub').textContent = '正在验证登录状态…';
        try {
            await gh('/user');
            await startApp();
        } catch (e) {
            localStorage.removeItem(GH_TOKEN_KEY);
            state.ghToken = '';
            $('gateError').textContent = '上次的 Token 已失效，请重新粘贴。';
            $('gateError').hidden = false;
            showView('gate');
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();