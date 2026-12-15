<img width="160" src="https://storage.googleapis.com/xevlabs-website-cms/strapi/Logo_white_f68427f47e/Logo_white_f68427f47e.png"/>

# Import Export with CSV for Strapi 5
Import/Export data from and to your database for Strapi 5 - a fork of [strapi-import-export](https://github.com/Prototypr/strapi-import-export?tab=readme-ov-file), but removed the JSON format, and used new library for CSV processing.

### NPM Install:
`npm i strapi-csv-import-export`

### Guide

This plugin allows you to import / export with csv format on strapi collection.

To do so, you need to add into the `config/plugin.ts`

```typescript
...
"strapi-csv-import-export": {
          config: {
            authorizedExports: ["api::machine.machine"],
            authorizedImports: ["api::machine.machine"]
  }
}
...
```

#### Config
`authorizedExports`: String[] - A list of collection slugs where you allow exports for the app
`authorizedImports`: String[] - A list of collection slugs where you allow imports for the app

> **ℹ️ Info :** By default, no collection is allowed for export / import.

#### Security
- `authorizedExports` / `authorizedImports` are enforced on both the admin routes and the content-API routes (`/api/strapi-csv-import-export/content/...`).
- `admin::` and `strapi::` slugs are always refused, even if they are listed in the config.
- On the content-API routes, the caller's role (or API token) also needs the collection's own permissions: `find` to export, `create` and `update` to import (`update` only for a single type, `upload` for `media`). This applies to the collection itself and to every nested relation: a collection is importable / exportable for a caller only if it is in the allow-list **and** the caller has these permissions on it.
- Importing a nested relation object (e.g. a CSV column `author.email`) only creates / updates the related entry if the related collection is importable. Otherwise the existing entry is linked by its `id` (`author.id`), and the row is refused if no valid id is given. Relations given as ids are not affected.
- Media urls are only downloaded if `media` is importable. Otherwise only files already in the media library are linked, and the row is refused if the file is not found.
- Media urls must be `http(s)` and must not point to a private, loopback or link-local address. Downloads are limited to 100 MB.
- Exports only include the `id` of relations to collections that are not exportable. Polymorphic relations are not exported.
- Export filters / sort on private fields, or on relations to collections that are not exportable, are refused with a `400`.
- On the content-API routes, exports only contain published entries, without their private attributes.

> **⚠️ Warning :** Versions `< 0.0.8` do not enforce these rules on the content-API routes and allow privilege escalation. Upgrade to `0.0.8` or later.

#### Upgrading to 0.0.8
`0.0.8` is a security release with breaking changes:
- **Roles and API tokens** calling the content-API routes need the collection permissions listed above, on top of the plugin's `importData` / `exportData` actions.
- **Media**: add `media` to `authorizedImports` (and grant `upload`) if your imports download files from urls. Urls pointing to private hosts (e.g. `localhost`) are no longer downloaded.
- **Nested relations**: add the related collections to `authorizedImports` / `authorizedExports` if your CSVs create related entries or need more than their `id`.
- **Admin export**: an export with filters that can't be applied now fails instead of returning the whole collection, and the whole-db export requires read access on every collection.
---

### Upgrades from the original repo
There was a few things added from the original repo
- Cleaning some code / removed comments
- Removed JSON V2 / JSON format
- Used [json-2-csv](ttps://github.com/mrodrig/json-2-csv) to parse and generate csv
- Added some config for CSV generation
- Added config to allow only some collections for import / export

---
### TODO

- Pass json-2-csv config as plugin config
- Re-introduce properly deepness
- More testing (media hasn't been tested)
- Add imports with relation lists
- ~~Added french translations~~