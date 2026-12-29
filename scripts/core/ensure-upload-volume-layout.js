#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

function clean(value) {
  return String(value || '').trim();
}

function ensureDir(dirPath) {
  const resolved = path.resolve(clean(dirPath));
  if (!resolved) return;
  try {
    if (fs.statSync(resolved).isDirectory()) return;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  const parent = path.dirname(resolved);
  if (parent === resolved) return;
  try {
    fs.statSync(parent);
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw error;
  }
  fs.mkdirSync(resolved, { recursive: true, mode: 0o755 });
}

const uploadsPath = clean(process.env.UPLOADS_PATH);
const packageRoot = clean(process.env.PACKAGE_STORAGE_ROOT);

if (uploadsPath) ensureDir(uploadsPath);
if (packageRoot) ensureDir(packageRoot);