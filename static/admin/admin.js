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
        allTags: [],      // [{name, count}] 仓库现有标签，供文章编辑器点选
        editorTags: [],   // 当前文章已选标签
        loadedMd: '',     // 打开文章时编辑器里的 Markdown 快照（未改动时不重写正文）
        current: null,    // 正在编辑的文章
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
        $('settingsView').hidden = name !== 'settings';
        const logged = !!state.ghToken && name !== 'gate';
        $('btnSettings').hidden = !logged;
        $('btnLogout').hidden = !logged;
        $('tabs').hidden = !logged;
        $('tabPosts').classList.toggle('active', name === 'list' || name === 'editor');
        $('tabSite').classList.toggle('active', name === 'settings');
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
            buildTagIndex(valid);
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

    function buildTagIndex(posts) {
        const counts = new Map();
        posts.forEach((p) => (p.tags || []).forEach((raw) => {
            const t = String(raw || '').trim();
            if (t) counts.set(t, (counts.get(t) || 0) + 1);
        }));
        state.allTags = Array.from(counts.entries())
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'));
    }

    // ---------------------------------------------------------------
    // 编辑器（Toast UI 富文本 / Markdown 源码）
    // ---------------------------------------------------------------
    let editingRaw = ''; // 当前编辑的原始内容（用于取 sha 等）
    let toastEditor = null;
    let editorMode = 'wysiwyg';

    function ensureEditor() {
        if (toastEditor) return toastEditor;
        if (!window.toastui || !window.toastui.Editor) {
            throw new Error('富文本编辑器脚本没有加载成功，请强制刷新页面重试');
        }
        try { window.toastui.Editor.setLanguage('zh-CN'); } catch (e) { /* ignore */ }
        toastEditor = new window.toastui.Editor({
            el: $('richEditor'),
            height: '620px',
            initialEditType: 'wysiwyg',
            previewStyle: 'vertical',
            language: 'zh-CN',
            initialValue: '',
            placeholder: '开始写正文吧…支持标题、列表、引用、代码块、表格；图片可以直接粘贴或拖进来，会自动上传到你的图床。',
            toolbarItems: [
                ['heading', 'bold', 'italic', 'strike'],
                ['quote', 'ul', 'ol', 'task'],
                ['table', 'image', 'link'],
                ['codeblock'],
            ],
            hooks: {
                addImageBlobHook: (blob, callback) => { handleEditorBlobUpload(blob, callback); },
            },
        });
        return toastEditor;
    }

    function setEditorMode(mode) {
        const editor = ensureEditor();
        const target = mode === 'markdown' ? 'markdown' : 'wysiwyg';
        const wasMd = editor.isMarkdownMode();
        if (target === 'markdown' && !wasMd) {
            // Toast UI 自带的 WYSIWYG→Markdown 会把相邻段落写成单换行，这里用 Turndown 转成标准 Markdown（段落间空一行）
            const normalized = wysiwygMarkdown();
            editor.changeMode('markdown');
            editor.setMarkdown(normalized, false);
        } else if (target === 'wysiwyg' && wasMd) {
            // 用 marked 解析 Markdown 再灌进富文本，保留两空格硬换行、嵌套强调等旧式写法
            const md = editor.getMarkdown();
            editor.changeMode('wysiwyg');
            editor.setHTML(markdownToHtml(md), false);
        }
        editorMode = target;
        $('btnModeRich').classList.toggle('active', target === 'wysiwyg');
        $('btnModeMd').classList.toggle('active', target === 'markdown');
    }

    function insertImageIntoEditor(url, alt) {
        const editor = ensureEditor();
        const safeAlt = String(alt || '图片').replace(/[\[\]]/g, '');
        if (editor.isMarkdownMode()) {
            editor.replaceSelection(`![${safeAlt}](${url})`);
        } else {
            editor.exec('addImage', { imageUrl: url, altText: safeAlt });
        }
    }

    // 把富文本 HTML 转成标准 Markdown（段落之间保留空行，Hugo 渲染才不会把两段并成一段）
    let mdConverter = null;
    function markdownToHtml(md) {
        if (window.marked && window.marked.parse) {
            try { return window.marked.parse(String(md || ''), { gfm: true, breaks: false }); } catch (e) { /* fallback */ }
        }
        return esc(String(md || '')).replace(/\n/g, '<br>');
    }
    function htmlToMarkdown(html) {
        if (!window.TurndownService) return null;
        if (!mdConverter) {
            mdConverter = new window.TurndownService({
                headingStyle: 'atx',
                hr: '***',
                bulletListMarker: '-',
                codeBlockStyle: 'fenced',
                fence: '```',
                emDelimiter: '*',
                strongDelimiter: '**',
                linkStyle: 'inlined',
                br: '  \n',
            });
            if (window.turndownPluginGfm && window.turndownPluginGfm.gfm) mdConverter.use(window.turndownPluginGfm.gfm);
        }
        // Toast UI 在段落之间会放一个空段落来撑出间距；先去掉这些空段落，Turndown 会按标准 Markdown 输出空行分隔段落
        const box = document.createElement('div');
        box.innerHTML = html || '';
        box.querySelectorAll('p').forEach((p) => {
            if (!p.textContent.trim() && !p.querySelector('img, video, iframe, hr')) p.remove();
        });
        return mdConverter.turndown(box.innerHTML);
    }

    function wysiwygMarkdown() {
        const editor = ensureEditor();
        const converted = htmlToMarkdown(editor.getHTML());
        const md = converted == null ? editor.getMarkdown() : converted;
        return md.replace(/^\n+/, '').replace(/\n+$/, '');
    }

    // 把编辑器里的 Markdown 同步到页面标题等；未改动正文时直接返回原文，避免往返转换改写原稿
    function currentBodyMarkdown() {
        if (!toastEditor) return (state.current && state.current.body) || '';
        const md = toastEditor.isMarkdownMode() ? toastEditor.getMarkdown() : wysiwygMarkdown();
        const cleaned = md.replace(/\n+$/, '');
        if (state.current && !state.current.isNew && state.loadedMd && cleaned === state.loadedMd) {
            return state.current.body || '';
        }
        return cleaned;
    }

    function openEditor(post, isNew) {
        state.current = post;
        $('editorModeLabel').textContent = isNew ? '新建文章' : ('编辑文章 · ' + post.fileName);
        $('fTitle').value = post.title || '';
        $('fSlug').value = post.slug || '';
        $('fDate').value = post.date || todayStr();
        state.editorTags = normalizeTags(post.tags);
        $('fTagInput').value = '';
        $('fDraft').checked = !!post.draft;
        $('fCover').value = (post.cover && post.cover.image) || '';
        $('fCoverAlt').value = (post.cover && post.cover.alt) || '';
        updateCoverPreview();
        setSaveStatus('');
        showView('editor');

        let editor;
        try {
            editor = ensureEditor();
        } catch (e) {
            toast(e.message || '编辑器加载失败');
            return;
        }
        setEditorMode('wysiwyg');
        // 不用 Toast UI 自带的 Markdown 解析：它会吞掉行尾两空格的硬换行；改用 marked 解析后灌入 HTML
        editor.setHTML(markdownToHtml(post.body || ''), false);
        state.loadedMd = wysiwygMarkdown();
        renderTagPicker();
    }

    // ---------------------------------------------------------------
    // 标签选择器
    // ---------------------------------------------------------------
    function normalizeTags(list) {
        const seen = new Set();
        const out = [];
        (list || []).forEach((raw) => {
            const t = String(raw || '').trim().replace(/^#+/, '');
            if (t && !seen.has(t)) { seen.add(t); out.push(t); }
        });
        return out;
    }

    function addTag(raw) {
        const name = String(raw || '').trim().replace(/^#+/, '').replace(/[,，]/g, '').trim();
        if (!name) return;
        if (!state.editorTags.includes(name)) state.editorTags.push(name);
        $('fTagInput').value = '';
        renderTagPicker();
    }

    function removeTag(name) {
        state.editorTags = state.editorTags.filter((t) => t !== name);
        renderTagPicker();
    }

    function toggleTag(name) {
        if (state.editorTags.includes(name)) removeTag(name);
        else addTag(name);
    }

    function renderTagPicker() {
        const selectedEl = $('tagSelected');
        const suggestEl = $('tagSuggest');
        if (!selectedEl || !suggestEl) return;
        const selected = state.editorTags;
        selectedEl.innerHTML = selected.length
            ? selected.map((t) => `<span class="tag-chip selected">${esc(t)}<button type="button" class="tag-chip-x" data-remove="${esc(t)}" title="移除">×</button></span>`).join('')
            : '<span class="tag-empty">还没有标签，点下面的已有标签或输入新标签</span>';

        const rawQ = $('fTagInput').value.trim();
        const q = rawQ.toLowerCase();
        const filtered = state.allTags.filter(({ name }) => !q || name.toLowerCase().includes(q));
        let html = '';
        if (rawQ && !state.allTags.some(({ name }) => name === rawQ) && !selected.includes(rawQ)) {
            html += `<button type="button" class="tag-option create" data-add="${esc(rawQ)}">＋ 新建标签「${esc(rawQ)}」</button>`;
        }
        html += filtered.map(({ name, count }) => {
            const on = selected.includes(name);
            return `<button type="button" class="tag-option${on ? ' active' : ''}" data-toggle="${esc(name)}"><span>${esc(name)}</span><span class="tag-count">${count}</span></button>`;
        }).join('');
        if (!filtered.length && !rawQ) html = '<span class="tag-empty">仓库里还没有标签</span>';
        suggestEl.innerHTML = html;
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
        const tags = normalizeTags(state.editorTags);
        return {
            title: $('fTitle').value.trim(),
            slug: $('fSlug').value.trim(),
            date: $('fDate').value,
            tags,
            draft: $('fDraft').checked,
            cover: { image: $('fCover').value.trim(), alt: $('fCoverAlt').value.trim() },
            body: currentBodyMarkdown(),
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
    // 封面预览
    // ---------------------------------------------------------------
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
    // 图片上传到自建图床（默认转 WebP，不改尺寸；可选是否压缩）
    // ---------------------------------------------------------------
    const UPLOAD_COMPRESS_KEY = 'blogadmin_upload_compress'; // '1' 开启压缩，默认 '0'
    const UPLOAD_FORMAT_KEY = 'blogadmin_upload_format';     // 'webp'（默认）| 'jpeg' | 'keep'
    const UPLOAD_QUALITY_KEY = 'blogadmin_upload_quality';   // 默认 0.82
    const UPLOAD_CONVERT_QUALITY = 0.92; // 不开启压缩、仅转格式时使用的高质量档位

    function fmtSize(bytes) {
        if (bytes >= 1048576) return (bytes / 1048576).toFixed(2) + ' MB';
        return Math.max(1, Math.round(bytes / 1024)) + ' KB';
    }

    function getUploadPrefs() {
        const q = parseFloat(localStorage.getItem(UPLOAD_QUALITY_KEY));
        return {
            compress: localStorage.getItem(UPLOAD_COMPRESS_KEY) === '1',
            format: localStorage.getItem(UPLOAD_FORMAT_KEY) || 'webp',
            quality: Math.min(1, Math.max(0.3, isNaN(q) ? 0.82 : q))
        };
    }

    // 保持原始宽高尺寸不变，只按「上传格式」重新编码（默认 WebP）。
    // 「上传前压缩」关闭时用高质量档位 0.92 转格式；开启时按设定质量压缩。
    // GIF / SVG 不处理；同格式且压缩后反而变大时保留原图。
    async function compressImage(file, prefs) {
        const type = file.type || '';
        const passthrough = { blob: file, name: file.name, compressed: false, converted: false, formatLabel: '', origSize: file.size, newSize: file.size };
        if (!type.startsWith('image/') || type === 'image/gif' || type === 'image/svg+xml') return passthrough;
        let outType, ext, label;
        if (prefs.format === 'webp') { outType = 'image/webp'; ext = '.webp'; label = 'WebP'; }
        else if (prefs.format === 'jpeg') { outType = 'image/jpeg'; ext = '.jpg'; label = 'JPEG'; }
        else {
            if (type === 'image/png' || type === 'image/webp' || type === 'image/jpeg') {
                outType = type; label = type === 'image/png' ? 'PNG' : (type === 'image/webp' ? 'WebP' : 'JPEG');
            } else { outType = 'image/jpeg'; label = 'JPEG'; }
            ext = outType === 'image/png' ? '.png' : (outType === 'image/webp' ? '.webp' : '.jpg');
        }
        // 格式不变且没开压缩：直接传原图
        if (!prefs.compress && outType === type) return passthrough;
        let bmp = null;
        try { bmp = await createImageBitmap(file); } catch (e) { return passthrough; }
        const w = bmp.width, h = bmp.height; // 不改尺寸
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (outType === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); }
        ctx.drawImage(bmp, 0, 0, w, h);
        if (bmp.close) bmp.close();
        const lossy = outType !== 'image/png';
        const q = prefs.compress ? prefs.quality : UPLOAD_CONVERT_QUALITY;
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, outType, lossy ? q : undefined));
        if (!blob) return passthrough;
        if (prefs.compress && outType === type && blob.size >= file.size) return passthrough;
        const name = file.name.replace(/\.[^.]+$/, '') + ext;
        return { blob, name, compressed: prefs.compress, converted: outType !== type, formatLabel: label, origSize: file.size, newSize: blob.size };
    }

    async function uploadImage(file) {
        const token = localStorage.getItem(IMG_TOKEN_KEY);
        if (!token) {
            openSettings();
            throw new Error('还没有填写图床 API Token，请先在「设置」里填好');
        }
        const packed = await compressImage(file, getUploadPrefs());
        const fd = new FormData();
        fd.append('file', packed.blob, packed.name);
        // serverCompress=false：不让图床服务端二次压缩，原图字节原样保存，WebP 也能正常上传
        const res = await fetch(`${IMGBED}/upload?uploadFolder=${encodeURIComponent(IMGBED_FOLDER)}&serverCompress=false`, {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + token },
            body: fd
        });
        if (!res.ok) throw new Error('图床上传失败（HTTP ' + res.status + '）');
        let data = null;
        try { data = await res.json(); } catch (e) { /* ignore */ }
        const item = Array.isArray(data) ? data[0] : data;
        if (!item || !item.src) throw new Error('图床返回异常：' + JSON.stringify(data).slice(0, 120));
        return {
            url: item.src.startsWith('http') ? item.src : IMGBED + item.src,
            compressed: packed.compressed,
            converted: packed.converted,
            formatLabel: packed.formatLabel,
            origSize: packed.origSize,
            newSize: packed.newSize
        };
    }

    function uploadSummary(ups, prefix) {
        let saved = 0, compressedCount = 0, convertedCount = 0;
        ups.forEach((up) => {
            if (up.compressed) { compressedCount++; saved += up.origSize - up.newSize; }
            else if (up.converted) convertedCount++;
        });
        let extra = '';
        if (compressedCount) extra += `，${compressedCount} 张已压缩` + (saved > 0 ? `省了 ${fmtSize(saved)}` : '');
        if (convertedCount) extra += `${extra ? '；' : ''}${convertedCount} 张已转 ${(getUploadPrefs().format || 'webp').toUpperCase()}`;
        return prefix + (extra ? `（${extra.replace(/^，/, '')}）` : '');
    }

    // 编辑器内粘贴 / 拖拽 / 点工具栏图片按钮触发：上传到图床后回调插入
    async function handleEditorBlobUpload(blob, callback) {
        try {
            let file = blob;
            if (!file.name) {
                const sub = (file.type || 'image/png').split('/')[1] || 'png';
                const ext = sub === 'jpeg' ? 'jpg' : sub;
                file = new File([file], `image-${Date.now()}.${ext}`, { type: file.type || 'image/png' });
            }
            toast('正在上传图片到图床…');
            const up = await uploadImage(file);
            const alt = (file.name || '图片').replace(/\.[^.]+$/, '');
            callback(up.url, alt);
            toast(uploadSummary([up], '图片已上传并插入正文'));
        } catch (e) {
            toast('图片上传失败：' + (e.message || e));
        }
    }

    async function handleBodyUpload(fileList) {
        const files = Array.from(fileList || []);
        if (!files.length) return;
        let editor;
        try { editor = ensureEditor(); } catch (e) { toast(e.message || '编辑器未就绪'); return; }
        const btn = $('btnUploadBody');
        btn.disabled = true;
        const ups = [];
        try {
            for (let i = 0; i < files.length; i++) {
                btn.textContent = `上传中 ${i + 1}/${files.length}…`;
                const up = await uploadImage(files[i]);
                ups.push(up);
                const alt = files[i].name.replace(/\.[^.]+$/, '');
                editor.focus();
                insertImageIntoEditor(up.url, alt);
            }
            toast(uploadSummary(ups, `已上传 ${ups.length} 张图片并插入正文`));
        } catch (e) {
            toast(e.message || '上传失败');
        } finally {
            btn.disabled = false;
            btn.textContent = '插入图片';
            $('bodyFiles').value = '';
        }
    }

    async function handleCoverUpload(file) {
        if (!file) return;
        const btn = $('btnUploadCover');
        btn.disabled = true;
        btn.textContent = '上传中…';
        try {
            const up = await uploadImage(file);
            $('fCover').value = up.url;
            if (!$('fCoverAlt').value.trim()) $('fCoverAlt').value = file.name.replace(/\.[^.]+$/, '');
            updateCoverPreview();
            toast(up.compressed
                ? `封面已上传（压缩为 ${up.formatLabel}：${fmtSize(up.origSize)} → ${fmtSize(up.newSize)}）`
                : (up.converted ? `封面已上传（转 ${up.formatLabel}：${fmtSize(up.origSize)} → ${fmtSize(up.newSize)}）` : '封面已上传（原图）'));
        } catch (e) {
            toast(e.message || '上传失败');
        } finally {
            btn.disabled = false;
            btn.textContent = '上传封面';
            $('coverFile').value = '';
        }
    }

    // ---------------------------------------------------------------
    // 站点设置（读写 hugo.toml / custom.css / 头像 / 站点图标）
    // ---------------------------------------------------------------
    const TOML_PATH = 'hugo.toml';
    const CSS_PATH = 'static/css/custom.css';
    const SOCIAL_ICONS = ['github', 'zhihu', 'telegram', 'bilibili', 'douban', 'neteasecloudmusic', 'wechat', 'email', 'rss', 'x', 'twitter', 'youtube', 'instagram', 'reddit', 'steam', 'qq', 'facebook', 'linkedin'];

    const siteState = {
        loaded: false,
        tomlRaw: '',
        cssRaw: '',
        site: null,
        pendingAvatar: null,
        pendingFavicon: null,
        pendingAvatarPreview: '',
    };

    function decodeTomlScalar(v) {
        v = String(v == null ? '' : v).trim();
        if (!v) return '';
        if (v.startsWith('"')) { try { return JSON.parse(v); } catch (e) { return v.slice(1, -1); } }
        if (v === 'true') return true;
        if (v === 'false') return false;
        if (/^-?\d+$/.test(v)) return parseInt(v, 10);
        return v;
    }

    function tomlBlocks(lines) {
        const blocks = [];
        let cur = null;
        for (let i = 0; i < lines.length; i++) {
            const h = lines[i].trim().match(/^(\[\[?[^\[\]]+\]?\])$/);
            if (h) {
                cur = { header: h[1], start: i, lines: [] };
                blocks.push(cur);
            } else if (cur) {
                cur.lines.push(lines[i]);
            }
        }
        return blocks;
    }

    function blockValue(block, key) {
        for (const l of block.lines) {
            const m = l.match(/^\s*([A-Za-z0-9_-]+)\s*=\s*(.+)$/);
            if (m && m[1] === key) return decodeTomlScalar(m[2]);
        }
        return undefined;
    }

    function parseSiteConfig(tomlRaw, cssRaw) {
        const lines = tomlRaw.split('\n');
        let firstSection = lines.findIndex((l) => /^\s*\[/.test(l));
        if (firstSection < 0) firstSection = lines.length;
        const top = {};
        for (let i = 0; i < firstSection; i++) {
            const m = lines[i].match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/);
            if (m) top[m[1]] = decodeTomlScalar(m[2]);
        }
        const blocks = tomlBlocks(lines);
        const blk = (header) => blocks.find((b) => b.header === header) || { lines: [] };
        const params = blk('[params]');
        const home = blk('[params.homeInfoParams]');
        const footer = blk('[params.footer]');
        const assets = blk('[params.assets]');
        const pag = blk('[pagination]');
        const socials = blocks.filter((b) => b.header === '[[params.socialIcons]]')
            .map((b) => ({ name: blockValue(b, 'name') || 'github', url: blockValue(b, 'url') || '' }));
        const menu = blocks.filter((b) => b.header === '[[menu.main]]')
            .map((b) => ({
                identifier: blockValue(b, 'identifier') || '',
                name: blockValue(b, 'name') || '',
                url: blockValue(b, 'url') || '',
            }));
        const accentMatch = String(cssRaw).match(/--accent:\s*(#[0-9a-fA-F]{3,8})/);
        return {
            title: top.title || '',
            copyright: top.copyright || '',
            description: blockValue(params, 'description') || '',
            author: blockValue(params, 'author') || '',
            defaultTheme: blockValue(params, 'defaultTheme') || 'auto',
            pagerSize: blockValue(pag, 'pagerSize') || 10,
            homeTitle: blockValue(home, 'Title') || '',
            homeBio: blockValue(home, 'Content') || '',
            imageUrl: blockValue(home, 'imageUrl') || '/images/avatar.png',
            hideCopyright: blockValue(footer, 'hideCopyright') === true,
            footerText: blockValue(footer, 'text') || '',
            assetsFavicon: blockValue(assets, 'favicon') || '/favicon.ico',
            accent: accentMatch ? accentMatch[1] : '#23B175',
            socials, menu,
        };
    }

    function tomlFindBlock(lines, header) {
        const start = lines.findIndex((l) => l.trim() === header);
        if (start < 0) return null;
        let end = lines.length;
        for (let i = start + 1; i < lines.length; i++) {
            if (/^\s*\[/.test(lines[i])) { end = i; break; }
        }
        return [start, end];
    }

    function tomlSetKey(lines, header, key, valueText) {
        const range = tomlFindBlock(lines, header);
        if (!range) {
            lines.push('', header, `  ${key} = ${valueText}`);
            return;
        }
        const [start, end] = range;
        const re = new RegExp('^(\\s*)' + key + '\\s*=');
        for (let i = start + 1; i < end; i++) {
            if (re.test(lines[i])) {
                const indent = lines[i].match(/^(\s*)/)[1] || '  ';
                lines[i] = `${indent}${key} = ${valueText}`;
                return;
            }
        }
        // 新插入的键沿用块内已有键的缩进
        let indent = '  ';
        for (let i = start + 1; i < end; i++) {
            const im = lines[i].match(/^(\s+)[A-Za-z0-9_-]+\s*=/);
            if (im) { indent = im[1]; break; }
        }
        lines.splice(start + 1, 0, `${indent}${key} = ${valueText}`);
    }

    function tomlRemoveKey(lines, header, key) {
        const range = tomlFindBlock(lines, header);
        if (!range) return;
        const [start, end] = range;
        const re = new RegExp('^\\s*' + key + '\\s*=');
        for (let i = start + 1; i < end; i++) {
            if (re.test(lines[i])) { lines.splice(i, 1); return; }
        }
    }

    function tomlSetTopKey(lines, key, valueText) {
        let firstSection = lines.findIndex((l) => /^\s*\[/.test(l));
        if (firstSection < 0) firstSection = lines.length;
        const re = new RegExp('^' + key + '\\s*=');
        for (let i = 0; i < firstSection; i++) {
            if (re.test(lines[i])) { lines[i] = `${key} = ${valueText}`; return; }
        }
        let idx = lines.findIndex((l) => /^title\s*=/.test(l));
        idx = idx >= 0 ? idx + 1 : 0;
        lines.splice(idx, 0, `${key} = ${valueText}`);
    }

    function tomlRemoveTopKey(lines, key) {
        let firstSection = lines.findIndex((l) => /^\s*\[/.test(l));
        if (firstSection < 0) firstSection = lines.length;
        const re = new RegExp('^' + key + '\\s*=');
        for (let i = 0; i < firstSection; i++) {
            if (re.test(lines[i])) { lines.splice(i, 1); return; }
        }
    }

    function tomlReplaceArrayBlocks(lines, header, newBlockLines) {
        const first = lines.findIndex((l) => l.trim() === header);
        for (;;) {
            const range = tomlFindBlock(lines, header);
            if (!range) break;
            lines.splice(range[0], range[1] - range[0]);
        }
        if (!newBlockLines.length) return;
        const idx = first < 0 ? lines.length : Math.min(first, lines.length);
        lines.splice(idx, 0, ...newBlockLines);
    }

    function buildSiteToml(site) {
        const lines = siteState.tomlRaw.split('\n');

        // timeZone 原来写在文件末尾的 [[menu.main]] 后面，TOML 语义上会算进最后一个菜单项，挪到顶层
        const tzIdx = lines.findIndex((l) => /^timeZone\s*=/.test(l));
        if (tzIdx >= 0) {
            const firstSection = lines.findIndex((l) => /^\s*\[/.test(l));
            if (firstSection >= 0 && tzIdx > firstSection) {
                const tzLine = lines[tzIdx];
                lines.splice(tzIdx, 1);
                const themeIdx = lines.findIndex((l) => /^theme\s*=/.test(l));
                lines.splice(themeIdx >= 0 ? themeIdx + 1 : 0, 0, tzLine);
            }
        }

        tomlSetTopKey(lines, 'title', JSON.stringify(site.title));
        if (site.copyright) tomlSetTopKey(lines, 'copyright', JSON.stringify(site.copyright));
        else tomlRemoveTopKey(lines, 'copyright');

        tomlSetKey(lines, '[params]', 'description', JSON.stringify(site.description));
        tomlSetKey(lines, '[params]', 'author', JSON.stringify(site.author));
        tomlSetKey(lines, '[params]', 'defaultTheme', JSON.stringify(site.defaultTheme));

        tomlSetKey(lines, '[pagination]', 'pagerSize', String(site.pagerSize));

        tomlSetKey(lines, '[params.homeInfoParams]', 'Title', JSON.stringify(site.homeTitle));
        tomlSetKey(lines, '[params.homeInfoParams]', 'imageUrl', JSON.stringify(site.imageUrl));
        tomlSetKey(lines, '[params.homeInfoParams]', 'Content', JSON.stringify(site.homeBio));

        tomlSetKey(lines, '[params.footer]', 'hideCopyright', site.hideCopyright ? 'true' : 'false');
        if (site.footerText) tomlSetKey(lines, '[params.footer]', 'text', JSON.stringify(site.footerText));
        else tomlRemoveKey(lines, '[params.footer]', 'text');

        if (siteState.pendingFavicon) {
            tomlSetKey(lines, '[params.assets]', 'favicon', '"/favicon.png"');
            tomlSetKey(lines, '[params.assets]', 'favicon16', '"/favicon.png"');
            tomlSetKey(lines, '[params.assets]', 'favicon32', '"/favicon.png"');
        }

        const socialLines = [];
        if (site.socials.length) {
            socialLines.push('');
            site.socials.forEach((so) => {
                socialLines.push('[[params.socialIcons]]');
                socialLines.push(`  name = ${JSON.stringify(so.name)}`);
                socialLines.push(`  url = ${JSON.stringify(so.url)}`);
            });
            socialLines.push('');
        }
        tomlReplaceArrayBlocks(lines, '[[params.socialIcons]]', socialLines);

        const menuLines = [];
        if (site.menu.length) {
            site.menu.forEach((m, i) => {
                menuLines.push('[[menu.main]]');
                if (m.identifier) menuLines.push(`  identifier = ${JSON.stringify(m.identifier)}`);
                menuLines.push(`  name = ${JSON.stringify(m.name)}`);
                menuLines.push(`  url = ${JSON.stringify(m.url)}`);
                menuLines.push(`  weight = ${(i + 1) * 10}`);
            });
        }
        tomlReplaceArrayBlocks(lines, '[[menu.main]]', menuLines);

        return lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n*$/, '\n');
    }

    function hexToRgb(hex) {
        let h = String(hex || '').replace('#', '');
        if (h.length === 3) h = h.split('').map((c) => c + c).join('');
        if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
        return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }

    function rgbToHex(r, g, b) {
        return '#' + [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
    }

    function darkenHex(hex, ratio) {
        const rgb = hexToRgb(hex);
        if (!rgb) return hex;
        return rgbToHex(rgb[0] * (1 - ratio), rgb[1] * (1 - ratio), rgb[2] * (1 - ratio));
    }

    function applyAccentToCss(css, accent) {
        const strong = darkenHex(accent, 0.16);
        return css
            .replace(/(--accent:\s*)#[0-9a-fA-F]{3,8}/, `$1${accent}`)
            .replace(/(--accent-strong:\s*)#[0-9a-fA-F]{3,8}/, `$1${strong}`);
    }

    function arrayBufferToBase64(buf) {
        const bytes = new Uint8Array(buf);
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return btoa(bin);
    }

    async function imageFileToSquarePngBase64(file, size) {
        const bitmap = await createImageBitmap(file);
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const s = Math.min(bitmap.width, bitmap.height);
        const sx = (bitmap.width - s) / 2;
        const sy = (bitmap.height - s) / 2;
        ctx.drawImage(bitmap, sx, sy, s, s, 0, 0, size, size);
        const blob = await new Promise((resolve, reject) => {
            canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('图片处理失败'))), 'image/png');
        });
        return arrayBufferToBase64(await blob.arrayBuffer());
    }

    // 用 Git Data API 一次性提交多个文件（hugo.toml + custom.css + 头像/图标）
    // GitHub 的 ref 接口有短时缓存，连续提交时可能拿到旧提交号导致 422，这里重试几次
    async function commitFiles(files, message) {
        let lastErr = null;
        for (let attempt = 0; attempt < 4; attempt++) {
            try {
                const ref = await gh(`/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}?_=${Date.now()}-${attempt}`);
                const parentSha = ref.object.sha;
                const parent = await gh(`/repos/${OWNER}/${REPO}/git/commits/${parentSha}`);
                const treeItems = [];
                for (const f of files) {
                    const blob = await gh(`/repos/${OWNER}/${REPO}/git/blobs`, {
                        method: 'POST',
                        body: { content: f.base64, encoding: 'base64' },
                    });
                    treeItems.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
                }
                const tree = await gh(`/repos/${OWNER}/${REPO}/git/trees`, {
                    method: 'POST',
                    body: { base_tree: parent.tree.sha, tree: treeItems },
                });
                const commit = await gh(`/repos/${OWNER}/${REPO}/git/commits`, {
                    method: 'POST',
                    body: { message, tree: tree.sha, parents: [parentSha] },
                });
                await gh(`/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`, {
                    method: 'PATCH',
                    body: { sha: commit.sha },
                });
                return commit.sha;
            } catch (e) {
                lastErr = e;
                if (e && (e.status === 422 || e.status === 409)) {
                    await new Promise((r) => setTimeout(r, 900));
                    continue;
                }
                throw e;
            }
        }
        throw lastErr;
    }

    function socialRowEl(item) {
        const div = document.createElement('div');
        div.className = 'row-item';
        const sel = document.createElement('select');
        sel.className = 'social-icon';
        const icons = SOCIAL_ICONS.slice();
        if (item.name && !icons.includes(item.name)) icons.unshift(item.name);
        icons.forEach((n) => {
            const opt = document.createElement('option');
            opt.value = n;
            opt.textContent = n;
            if (n === item.name) opt.selected = true;
            sel.appendChild(opt);
        });
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'social-url';
        inp.placeholder = 'https://...';
        inp.value = item.url || '';
        inp.spellcheck = false;
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn btn-danger-ghost';
        del.textContent = '删除';
        del.addEventListener('click', () => div.remove());
        div.append(sel, inp, del);
        return div;
    }

    function menuRowEl(item) {
        const div = document.createElement('div');
        div.className = 'row-item';
        div.dataset.identifier = item.identifier || '';
        const name = document.createElement('input');
        name.type = 'text';
        name.className = 'menu-name';
        name.placeholder = '名称（如 相册）';
        name.value = item.name || '';
        const url = document.createElement('input');
        url.type = 'text';
        url.className = 'menu-url';
        url.placeholder = '链接（站内如 /archives/，站外 https://...）';
        url.value = item.url || '';
        url.spellcheck = false;
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn btn-danger-ghost';
        del.textContent = '删除';
        del.addEventListener('click', () => div.remove());
        div.append(name, url, del);
        return div;
    }

    function setSiteStatus(text, cls) {
        const el = $('siteStatus');
        el.textContent = text || '';
        el.className = 'save-status' + (cls ? ' ' + cls : '');
    }

    function fillSiteForm(site) {
        $('sTitle').value = site.title || '';
        $('sAuthor').value = site.author || '';
        $('sDescription').value = site.description || '';
        $('sTheme').value = ['auto', 'light', 'dark'].includes(site.defaultTheme) ? site.defaultTheme : 'auto';
        $('sPager').value = site.pagerSize || 10;
        $('sHomeTitle').value = site.homeTitle || '';
        $('sAvatarUrl').value = site.imageUrl || '';
        $('sHomeBio').value = site.homeBio || '';
        const accent = /^#[0-9a-fA-F]{6}$/.test(site.accent) ? site.accent : '#23b175';
        $('sAccent').value = accent;
        $('sAccentColor').value = accent;
        $('sCopyright').value = site.copyright || '';
        $('sFooterText').value = site.footerText || '';
        $('sHideCopyright').checked = !!site.hideCopyright;
        $('avatarPreview').src = siteState.pendingAvatarPreview || `${SITE}/images/avatar.png?t=${Date.now()}`;
        $('faviconPreview').src = `${SITE}${site.assetsFavicon || '/favicon.ico'}?t=${Date.now()}`;
        const sl = $('socialList');
        sl.innerHTML = '';
        (site.socials || []).forEach((so) => sl.appendChild(socialRowEl(so)));
        const ml = $('menuList');
        ml.innerHTML = '';
        (site.menu || []).forEach((m) => ml.appendChild(menuRowEl(m)));
    }

    function readSiteForm() {
        const socials = Array.from(document.querySelectorAll('#socialList .row-item')).map((row) => ({
            name: row.querySelector('.social-icon').value,
            url: row.querySelector('.social-url').value.trim(),
        })).filter((so) => so.url);
        const menu = Array.from(document.querySelectorAll('#menuList .row-item')).map((row) => ({
            identifier: row.dataset.identifier || '',
            name: row.querySelector('.menu-name').value.trim(),
            url: row.querySelector('.menu-url').value.trim(),
        })).filter((m) => m.name && m.url);
        return {
            title: $('sTitle').value.trim(),
            copyright: $('sCopyright').value.trim(),
            description: $('sDescription').value.trim(),
            author: $('sAuthor').value.trim(),
            defaultTheme: $('sTheme').value,
            pagerSize: Math.max(1, parseInt($('sPager').value, 10) || 10),
            homeTitle: $('sHomeTitle').value.trim(),
            homeBio: $('sHomeBio').value.trim(),
            imageUrl: $('sAvatarUrl').value.trim() || '/images/avatar.png',
            hideCopyright: $('sHideCopyright').checked,
            footerText: $('sFooterText').value.trim(),
            assetsFavicon: (siteState.site && siteState.site.assetsFavicon) || '/favicon.ico',
            accent: $('sAccent').value.trim(),
            socials, menu,
        };
    }

    async function loadSiteSettings(force) {
        if (siteState.loaded && !force) {
            fillSiteForm(siteState.site);
            return;
        }
        setSiteStatus('正在读取站点配置…');
        try {
            const bust = `?ref=${BRANCH}&_=${Date.now()}`;
            const [tomlC, cssC] = await Promise.all([
                gh(`/repos/${OWNER}/${REPO}/contents/${TOML_PATH}${bust}`),
                gh(`/repos/${OWNER}/${REPO}/contents/${CSS_PATH}${bust}`),
            ]);
            siteState.tomlRaw = b64decode(tomlC.content);
            siteState.cssRaw = b64decode(cssC.content);
            siteState.site = parseSiteConfig(siteState.tomlRaw, siteState.cssRaw);
            siteState.pendingAvatar = null;
            siteState.pendingFavicon = null;
            siteState.pendingAvatarPreview = '';
            siteState.loaded = true;
            fillSiteForm(siteState.site);
            setSiteStatus('');
        } catch (e) {
            setSiteStatus('读取失败：' + friendlyError(e), 'err');
        }
    }

    async function saveSiteSettings() {
        const site = readSiteForm();
        if (!site.title) { setSiteStatus('请填写站点标题', 'err'); return; }
        if (!site.homeTitle) { setSiteStatus('请填写首页大标题', 'err'); return; }
        if (!/^#[0-9a-fA-F]{6}$/.test(site.accent)) { setSiteStatus('强调色格式应为 #RRGGBB，例如 #23B175', 'err'); return; }
        if (siteState.pendingAvatar) site.imageUrl = '/images/avatar.png';
        if (siteState.pendingFavicon) site.assetsFavicon = '/favicon.png';
        const btn = $('btnSaveSite');
        btn.disabled = true;
        setSiteStatus('正在提交到 GitHub…');
        try {
            const newToml = buildSiteToml(site);
            const newCss = applyAccentToCss(siteState.cssRaw, site.accent);
            const files = [];
            if (newToml !== siteState.tomlRaw) files.push({ path: TOML_PATH, base64: b64encode(newToml) });
            if (newCss !== siteState.cssRaw) files.push({ path: CSS_PATH, base64: b64encode(newCss) });
            if (siteState.pendingAvatar) files.push({ path: 'static/images/avatar.png', base64: siteState.pendingAvatar });
            if (siteState.pendingFavicon) files.push({ path: 'static/favicon.png', base64: siteState.pendingFavicon });
            if (!files.length) {
                setSiteStatus('没有修改需要保存');
                btn.disabled = false;
                return;
            }
            await commitFiles(files, `后台更新站点设置：${site.title}`);
            siteState.tomlRaw = newToml;
            siteState.cssRaw = newCss;
            siteState.site = site;
            siteState.pendingAvatar = null;
            siteState.pendingFavicon = null;
            fillSiteForm(site);
            setSiteStatus('✓ 已保存到仓库，约 1 分钟后自动部署上线。', 'ok');
            toast('站点设置已保存，等待自动部署');
        } catch (e) {
            setSiteStatus('保存失败：' + friendlyError(e), 'err');
        } finally {
            btn.disabled = false;
        }
    }

    function openSiteTab() {
        showView('settings');
        loadSiteSettings(false);
    }

    // ---------------------------------------------------------------
    // 设置弹窗
    // ---------------------------------------------------------------
    function openSettings() {
        $('fImgToken').value = localStorage.getItem(IMG_TOKEN_KEY) || '';
        const prefs = getUploadPrefs();
        $('fUploadCompress').checked = prefs.compress;
        $('fUploadFormat').value = prefs.format;
        $('fUploadQuality').value = prefs.quality;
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
            siteState.loaded = false;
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
        $('btnModeRich').addEventListener('click', () => setEditorMode('wysiwyg'));
        $('btnModeMd').addEventListener('click', () => setEditorMode('markdown'));
        $('btnUploadBody').addEventListener('click', () => $('bodyFiles').click());
        $('bodyFiles').addEventListener('change', (e) => handleBodyUpload(e.target.files));
        $('btnUploadCover').addEventListener('click', () => $('coverFile').click());
        $('coverFile').addEventListener('change', (e) => handleCoverUpload(e.target.files[0]));
        $('btnClearCover').addEventListener('click', () => {
            $('fCover').value = '';
            updateCoverPreview();
        });
        $('fCover').addEventListener('change', updateCoverPreview);

        // 标签选择器
        $('fTagInput').addEventListener('input', renderTagPicker);
        $('fTagInput').addEventListener('keydown', (e) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
                e.preventDefault();
                addTag($('fTagInput').value);
            } else if (e.key === 'Backspace' && !$('fTagInput').value && state.editorTags.length) {
                e.preventDefault();
                removeTag(state.editorTags[state.editorTags.length - 1]);
            }
        });
        $('tagSelected').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-remove]');
            if (btn) removeTag(btn.dataset.remove);
        });
        $('tagSuggest').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-toggle],[data-add]');
            if (!btn) return;
            if (btn.dataset.add != null) addTag(btn.dataset.add);
            else if (btn.dataset.toggle != null) toggleTag(btn.dataset.toggle);
        });

        // 标签页
        $('tabPosts').addEventListener('click', () => { showView('list'); });
        $('tabSite').addEventListener('click', openSiteTab);

        // 站点设置
        $('btnReloadSite').addEventListener('click', () => loadSiteSettings(true));
        $('btnResetSite').addEventListener('click', () => {
            if (siteState.site) {
                siteState.pendingAvatar = null;
                siteState.pendingFavicon = null;
                siteState.pendingAvatarPreview = '';
                fillSiteForm(siteState.site);
            }
            setSiteStatus('');
        });
        $('btnSaveSite').addEventListener('click', saveSiteSettings);
        $('btnAddSocial').addEventListener('click', () => $('socialList').appendChild(socialRowEl({ name: 'github', url: '' })));
        $('btnAddMenu').addEventListener('click', () => $('menuList').appendChild(menuRowEl({ name: '', url: '' })));
        $('sAccentColor').addEventListener('input', () => { $('sAccent').value = $('sAccentColor').value; });
        $('sAccent').addEventListener('input', () => {
            const v = $('sAccent').value.trim();
            if (/^#[0-9a-fA-F]{6}$/.test(v)) $('sAccentColor').value = v.toLowerCase();
        });
        $('btnResetAccent').addEventListener('click', () => {
            $('sAccent').value = '#23B175';
            $('sAccentColor').value = '#23b175';
        });
        $('btnUploadAvatar').addEventListener('click', () => $('avatarFile').click());
        $('avatarFile').addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            try {
                const b64 = await imageFileToSquarePngBase64(file, 256);
                siteState.pendingAvatar = b64;
                siteState.pendingAvatarPreview = URL.createObjectURL(file);
                $('avatarPreview').src = siteState.pendingAvatarPreview;
                $('sAvatarUrl').value = '/images/avatar.png';
                toast('新头像已就绪，点「保存站点设置」后生效');
            } catch (err) {
                toast('头像处理失败：' + (err.message || err));
            }
            e.target.value = '';
        });
        $('btnUploadFavicon').addEventListener('click', () => $('faviconFile').click());
        $('faviconFile').addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            try {
                const b64 = await imageFileToSquarePngBase64(file, 64);
                siteState.pendingFavicon = b64;
                $('faviconPreview').src = URL.createObjectURL(file);
                toast('新站点图标已就绪，点「保存站点设置」后生效');
            } catch (err) {
                toast('图标处理失败：' + (err.message || err));
            }
            e.target.value = '';
        });

        // 设置弹窗
        $('btnCloseSettings').addEventListener('click', closeSettings);
        $('btnSaveSettings').addEventListener('click', () => {
            const v = $('fImgToken').value.trim();
            if (v) localStorage.setItem(IMG_TOKEN_KEY, v);
            else localStorage.removeItem(IMG_TOKEN_KEY);
            localStorage.setItem(UPLOAD_COMPRESS_KEY, $('fUploadCompress').checked ? '1' : '0');
            localStorage.setItem(UPLOAD_FORMAT_KEY, $('fUploadFormat').value || 'webp');
            const q = parseFloat($('fUploadQuality').value);
            localStorage.setItem(UPLOAD_QUALITY_KEY, String(Math.min(1, Math.max(0.3, isNaN(q) ? 0.82 : q))));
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