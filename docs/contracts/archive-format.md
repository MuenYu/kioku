# Contract: archive format (`.kioku`)

One format for export, backup and restore. Format version **1**.

## Layout

A zip file containing exactly:

| Entry | Compression | Notes |
|---|---|---|
| `manifest.json` | deflate | Written first |
| `collection.sqlite` | deflate | A `VACUUM INTO` snapshot, never the live file |
| `media/<sha256>.<ext>` | stored | Zero or more; already-compressed formats are not recompressed |

## `manifest.json`

```json
{
  "format": "kioku-archive",
  "format_version": 1,
  "schema_version": 1,
  "app_version": "0.1.0",
  "exported_at": 1764547200000,
  "files": [
    { "path": "collection.sqlite", "sha256": "…", "size": 123456 },
    { "path": "media/ab12….png", "sha256": "ab12…", "size": 2048 }
  ]
}
```

`files` lists every entry except `manifest.json`. Readers ignore unknown fields.

## Import rules

An archive is rejected with `Error::InvalidArchive` (or `Error::UnsupportedVersion`), leaving the collection
unchanged, when:

- `manifest.json` is missing, larger than 16 MiB, not valid JSON, or `format` is not `kioku-archive`;
- `format_version` or `schema_version` is newer than supported (`UnsupportedVersion`);
- an entry path is absolute, contains `..` or a backslash, or is not `manifest.json`, `collection.sqlite` or
  `media/<64 hex>.<ext>`;
- an entry is missing from `files`, a listed file is missing, or a size or SHA-256 does not match;
- a media file's name does not match its SHA-256;
- there are more than 200 000 entries or more than 8 GiB uncompressed in total (checked while extracting, not
  only from headers).

The database is opened read-only with `trusted_schema=OFF` and SQLite's defensive mode, from a private temporary
copy. Only known tables and columns are read; triggers and views in the file are never executed. It is never used
as the live database.
