-- Phase 2 advanced: conversion cache for DFF/TXD -> GLB outputs.
-- Additive only; existing tables (objects, img_entries, ide_models, ...) are untouched.

CREATE TABLE IF NOT EXISTS conversion_cache (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    cache_key     TEXT NOT NULL UNIQUE,
    source_id     INTEGER NOT NULL,
    img_entry_id  INTEGER,
    entry_name    TEXT NOT NULL DEFAULT '',
    format        TEXT NOT NULL DEFAULT 'glb',
    output_path   TEXT NOT NULL DEFAULT '',
    output_bytes  INTEGER NOT NULL DEFAULT 0,
    vertex_count  INTEGER NOT NULL DEFAULT 0,
    triangle_count INTEGER NOT NULL DEFAULT 0,
    material_count INTEGER NOT NULL DEFAULT 0,
    texture_count INTEGER NOT NULL DEFAULT 0,
    status        TEXT NOT NULL DEFAULT 'ok',
    note          TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_conversion_cache_entry ON conversion_cache (entry_name);
