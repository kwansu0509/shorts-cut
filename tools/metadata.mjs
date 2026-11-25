// 설명란 조립: 원본·원작자 출처를 빠짐없이 덧붙인다
import { cliMain, readJson } from './lib/paths.mjs';
import { getCreator } from './creators.mjs';
import path from 'node:path';

export function buildDescription(meta, creator, source) {
  const body = String(meta?.description ?? '').replace(/\s+$/, '');
  const has = (line) => body.split(/\r?\n/).some((l) => l.trim() === line.trim());
  const add = [];
  const push = (line) => { if (line && line.trim() && !has(line) && !add.includes(line)) add.push(line); };
  push(source?.url ? `원본: ${source.url}` : '');
  push(creator ? `원작자: ${creator.channel_name ?? ''} ${creator.channel_url ?? ''}`.trimEnd() : '');
  push(creator?.credit_text ?? '');
  push('#Shorts');
  if (!add.length) return body;
  return (body ? `${body}\n\n` : '') + add.join('\n');
}

cliMain(import.meta.url, ({ pos }) => {
  const [metaFile, sourceFile] = pos;
  if (!metaFile || !sourceFile) throw new Error('사용법: metadata.mjs <09_metadata.json> <01_source.json>');
  const source = readJson(path.resolve(sourceFile));
  return { description: buildDescription(readJson(path.resolve(metaFile)), getCreator(source.channel_id), source) };
});
