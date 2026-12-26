# Toolframe Docs

Read [Toolframe Docs](https://toolframe.github.io/toolframe-docs/) to learn how to run a Python application, build a plugin, and choose providers for interfaces, storage, and access. The guides are written in this repository and published as a static Astro Starlight site.

## Preview the site

Use Node.js 24.22.1 and pnpm 11.18.0. Start the development server from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [the local documentation](http://localhost:4321/toolframe-docs/). Editing a guide refreshes the development preview. To try full-text search, build and serve the production files.

```sh
pnpm build
pnpm check:site
pnpm preview
```

## Read the guides as Markdown

Fetch `/toolframe-docs/llms.txt` from the built site to find guides by topic. Each entry links to a Markdown file with the same examples and tables as the HTML guide. The homepage is available at `/toolframe-docs/index.md`. Every guide also advertises its Markdown URL in a `<link rel="alternate" type="text/markdown">` element.

Search `llms.txt` for a registered plugin ID or Python package name to find its guide. To compare plugins by task, read the [plugin directory](src/content/docs/plugins/map.mdx). Its Markdown table links each ID to the matching guide and each package to its GitHub repository.

With the production preview running, try the index, the directory, and the first-app tutorial.

```sh
curl -fsS http://localhost:4321/toolframe-docs/llms.txt
curl -fsS http://localhost:4321/toolframe-docs/plugins/map.md
curl -fsS http://localhost:4321/toolframe-docs/core/quick-start.md
```

## Write a guide

Add a Markdown or MDX file under [src/content/docs](src/content/docs). Set its frontmatter `title` and `description`. For example, `src/content/docs/core/quick-start.mdx` serves the guide at `/toolframe-docs/core/quick-start/`. Add its entry to the [sidebar](src/lib/navigation.mjs).

Start with something the reader wants to accomplish. Show one example and what they should see when it works. Link to the existing guide when a task already has instructions. Use a Starlight `Steps` list for a sequence, `Tabs` for alternatives, or an `Aside` for a decision the reader needs to make at that point. The [first-app tutorial](src/content/docs/core/quick-start.mdx) and [plugin directory](src/content/docs/plugins/index.mdx) illustrate the two main page types.

Use relative links between guides, resolved from the published page's directory. Keep screenshot assets under `src/assets/` and give each image alt text describing what readers should recognize.

For a new public plugin, add its registered ID, distribution name, and a short task description to the [plugin map](src/lib/plugin-map.mjs). Check the ID and distribution name in the plugin's `pyproject.toml`. The directory tests compare its repository link with the [source pins](.gitmodules).

## Verify product behavior

Use publicly accessible product sources for guides and examples. The [source pins](.gitmodules) identify the versions used to check examples. A normal site build reads the guides in this checkout. To inspect a package implementation while editing a guide, initialize its reference checkout.

```sh
git submodule update --init -- sources/plugins/web
```

After an upstream release, `pnpm docs:update plugins/web <tag-or-full-sha>` stages the new pin. Review it with `git diff --cached --submodule`, update the reference checkout, and exercise the affected examples. Update the [package versions](src/content/docs/reference/versions.mdx) and any links to the previous tag. Commit the revised guide and its source pin together.

## Publish to GitHub Pages

Run `pnpm test`, `pnpm build`, and `pnpm check:site` before submitting a change. The site checks cover internal links, anchors, assets, plugin directory entries, and a live SDK search under the Pages project path.

In the GitHub repository, select **Settings → Pages → Source → GitHub Actions**. The [Pages workflow](.github/workflows/pages.yml) checks pull requests and publishes the verified `dist/` artifact from `main` to `https://toolframe.github.io/toolframe-docs/`.

The production build reads the public Web Analytics site token from the GitHub Actions repository variable `CLOUDFLARE_WEB_ANALYTICS_TOKEN`. To check visits, page views, and popular guides, open **Observability → Analytics → Web analytics** in the Cloudflare dashboard and select **toolframe.github.io**.
