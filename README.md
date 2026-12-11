# Toolframe Docs

Toolframe Docs builds a searchable reference for Toolframe Core, the SDK, and public plugins. Each package owns its Markdown, MDX, and illustrations. This site records the source revisions and publishes their guides together using Astro and Starlight.

## Quick start

From a checkout of this repository, use Node.js 24.22.1 and pnpm 11.18.0.

```sh
git submodule update --init --jobs 8
pnpm install --frozen-lockfile
pnpm dev
```

Open the local site at [localhost:4321/toolframe-docs/](http://localhost:4321/toolframe-docs/). Full-text search is available in the production preview.

```sh
pnpm build
pnpm check:site
pnpm preview
```

## Edit a guide

Use **Edit page** to open the file in its owning repository. A package's root README introduces that package. Guides keep their directory structure under its section.

| Source | Site path |
| --- | --- |
| `toolframe-core/README.md` | `/toolframe-docs/core/` |
| `toolframe-sdk/docs/contracts.md` | `/toolframe-docs/sdk/contracts/` |
| `toolframe-web/docs/authoring.md` | `/toolframe-docs/plugins/web/authoring/` |

Markdown and MDX can share a directory. A page takes its title from frontmatter or its first H1. Use a leading underscore for MDX fragments inside `docs/`, for example `docs/_partials/example.mdx`. Other pages can import the fragment without giving it a published URL. Keep relative image and component imports alongside their source files. MDX also supports Starlight components, Astro modules such as `astro:assets`, and packages declared in this site's `package.json`.

Links between published guides open the matching version on this site. An explicit GitHub link to a guide that exists only on an upstream branch keeps its original URL.

To set a different title or resolve a route collision, add an entry to `source-overrides.json` in the root of this repository. Key each entry by source and original file path. Both fields are optional. A `title` takes precedence over the source title. A `slug` sets the path within the source's section and updates links to that page.

```json
{
  "sdk": {
    "docs/contracts.md": { "title": "Plugin contracts", "slug": "reference/contracts" }
  }
}
```

This example publishes the guide at `/toolframe-docs/sdk/reference/contracts/`. Use lowercase letters, digits, and hyphens in each slash-separated segment.

To preview uncommitted content, point a source key at your checkout. Paths in this example assume the two repositories are siblings.

```sh
pnpm dev --source sdk=../toolframe-sdk
```

Restart the preview to import further changes from the source checkout. For a pinned build with existing checkouts in a different directory, pass `--workspace <directory>` to `pnpm build`. Each checkout must contain its recorded Git commit.

## Update the published sources

Git records the exact commit for each source listed in [.gitmodules](.gitmodules). After a package release, select its tag or full commit SHA, review the pointer change, and run the checks. The following example selects the Web provider's v0.1.1 release.

```sh
pnpm docs:update plugins/web v0.1.1
git diff --cached --submodule
pnpm test
pnpm build
pnpm check:site
```

The update stages one Git pointer. After committing it, use `git submodule update --init` to bring local source checkouts to the recorded versions.

To include another public plugin, add its Git submodule under `sources/plugins/<plugin-id>` using `plugins/<plugin-id>` as the submodule name. Record the intended release and commit the submodule configuration and pointer together. The importer picks up the root README and guides under `docs/`.

## Publish with GitHub Pages

In the `toolframe/toolframe-docs` repository, select **Settings → Pages → Source → GitHub Actions**. The [Pages workflow](.github/workflows/pages.yml) validates pull requests and deploys the checked `dist/` artifact from `main`. The project site is configured for `https://toolframe.github.io/toolframe-docs/`. The deployed files contain the pages, images, styles, scripts, and Pagefind index needed to serve the documentation on a static host.
