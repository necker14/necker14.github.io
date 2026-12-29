# Kevin的自留地（Hugo + PaperMod）

个人博客源码，2026-12 从 Hexo（Puma 主题）迁移而来。推送 `main` 分支后由 GitHub Actions 自动构建并发布到 <https://necker14.github.io/>。

## 目录说明

| 路径 | 用途 |
| --- | --- |
| `content/posts/*.md` | 全部文章（Markdown，文件名即 URL 里的 slug，`/post/<slug>/`） |
| `content/archives.md` | 「归档」页（使用 PaperMod 的 archives 布局） |
| `hugo.toml` | 站点配置：标题、导航、社交链接、页脚格言等 |
| `static/` | 站点静态资源：`favicon.ico`、头像 `/images/avatar.png`、`/css/custom.css`（绿色强调色等自定义样式） |
| `static/css/custom.css` | 覆盖 PaperMod 默认样式：绿色主色 #23B175、首页 hero 卡片、PC 端双列卡片与阅读宽度等 |
| `static/admin/` | 站内管理后台（`/admin/`），单页应用，直接用 GitHub API 读写文章 |
| `themes/PaperMod` | 主题（git submodule） |
| `.github/workflows/deploy.yml` | 推送到 GitHub Actions 自动部署到 GitHub Pages |

## 写一篇新文章

```bash
hugo new content posts/我的新文章.md
```

新文章 front matter 模板：

```yaml
---
title: "文章标题"
date: 2026-12-28
tags: ["标签一", "标签二"]
description: "列表页/SEO 摘要（可选）"
draft: false
cover:
  image: "https://cloudflare-imgbed-dxo.pages.dev/file/blog/xxx.jpg"  # 封面图，图床外链
  alt: "封面替代文字"
  relative: false
---
```

- 草稿把 `draft: true` 改回 `false` 再推送即可发布。
- 文章的封面图 `cover.image` 和正文图片都放在自建图床 <https://cloudflare-imgbed-dxo.pages.dev/>（Maryt ImgHub），上传后把返回的 `/file/blog/...` 链接拼上域名即可使用。
- 正文图片直接写 Markdown：`![说明](https://cloudflare-imgbed-dxo.pages.dev/file/blog/xxx.jpg)`。

## 站内管理后台（/admin/）

线上地址：<https://necker14.github.io/admin/>，不用本地环境，浏览器里就能增删改文章、上传图片。

1. **首次连接 GitHub**：按页面提示创建一个 Fine-grained Token（Repository access 只选 `necker14/necker14.github.io`，Repository permissions → Contents 设为 Read and write），粘贴后点「连接」。Token 只存在当前浏览器的 localStorage。
2. **设置图床 Token**：点右上角「设置」，填入图床 API Token（仅需 upload 权限，可在图床管理后台 → API Token 里创建），之后就能在正文/封面处直接上传图片到图床 `blog` 目录。上传前可在右上角「图床设置」里修改图床地址、上传目录，并选择上传格式与是否压缩：默认把 JPG/PNG 转成 WebP 后上传（不改宽高尺寸，关闭压缩时用高质量 0.92 转格式），开启压缩后按设定质量（默认 0.82）压缩；格式也可选 JPEG/保持原格式，GIF/SVG 不处理。
3. 支持：文章列表、新建/编辑文章（标题、slug、日期、标签、草稿、封面、正文）、删除文章、上传正文图片和封面。正文默认用 Toast UI 富文本编辑器（所见即所得），可切换到 Markdown 源码；粘贴/拖拽或点「插入图片」都会自动上传到图床并插入图片。标签可直接点选已有标签，也可输入新标签回车添加。
4. 保存/删除会直接向 `main` 分支提交 commit，GitHub Actions 约 1 分钟后自动部署上线；草稿（`draft: true`）不会发布。

后台分两个标签页：

- **文章**：文章列表、新建/编辑/删除；编辑页为「正文 + 右侧发布设置」布局，富文本 / Markdown 源码双模式，标签从仓库现有标签中点选或新增，正文图片与封面上传到图床。
- **站点设置**：可视化修改 `hugo.toml` 与 `static/css/custom.css`——站点标题、作者、描述、默认主题、首页每页文章数、首页大标题/副标题、头像（上传自动裁成 256×256 PNG）、站点图标 favicon、强调色、社交链接（增删/换图标）、导航菜单（增删/排序）、版权文字与页脚额外文字。保存时通过 Git Data API 一次性提交多个文件，约 1 分钟后自动部署。

后台是纯静态页面，代码在 `static/admin/`（`index.html` + `admin.css` + `admin.js` + 本地化的 `marked.min.js`），富文本编辑器用自托管的 Toast UI Editor + Turndown（`static/admin/vendor/`），不依赖外部 CDN；`robots.txt` 已屏蔽 `/admin/`。

## 本地预览

```bash
brew install hugo          # 需要 0.146+，当前固定 0.173.2
git submodule update --init --recursive
hugo server -D             # 打开 http://localhost:1313
```

## 发布

```bash
git add -A && git commit -m "新文章：xxx" && git push origin main
```

推送后 GitHub Actions 会自动构建并发布，一般 1 分钟内上线。

## 备注

- 主题 PaperMod 版本：见 `themes/PaperMod` 子模块。
- 旧站（Hexo 生成的静态 HTML）保留在仓库的 `master` 分支，可随时回滚。
- 旧站的 Gitalk 评论未迁移（Gitalk 依赖原仓库的 Issues 与 OAuth 配置），如需要可改用 Giscus（基于 GitHub Discussions）。