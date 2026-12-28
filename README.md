# Kevin的自留地（Hugo + PaperMod）

个人博客源码，2026-12 从 Hexo（Puma 主题）迁移而来。推送 `main` 分支后由 GitHub Actions 自动构建并发布到 <https://necker14.github.io/>。

## 目录说明

| 路径 | 用途 |
| --- | --- |
| `content/posts/*.md` | 全部文章（Markdown，文件名即 URL 里的 slug，`/post/<slug>/`） |
| `content/archives.md` | 「归档」页（使用 PaperMod 的 archives 布局） |
| `hugo.toml` | 站点配置：标题、导航、社交链接、页脚格言等 |
| `static/` | 站点静态资源：`favicon.ico`、头像 `/images/avatar.png`、`/css/custom.css`（绿色强调色等自定义样式） |
| `static/css/custom.css` | 覆盖 PaperMod 默认样式，保持旧站的 #23B175 绿色主色 |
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